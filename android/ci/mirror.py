"""Publish only the already-released, signed public APK to a dedicated CDN branch."""
import base64, hashlib, json, os, pathlib, re, subprocess, urllib.request

def api(path, method="GET", value=None):
    args=["gh","api",path,"--method",method]
    data=None
    if value is not None:
        args+=["--input","-"]
        data=json.dumps(value).encode()
    return json.loads(subprocess.check_output(args,input=data))

def main():
    repo=os.environ["GITHUB_REPOSITORY"]
    code=os.environ["CODE"]
    digest=os.environ["EXPECTED_DIGEST"]
    if repo!="Mr-Y-LYB/dsh-lan-gallery" or os.environ["GITHUB_REF"]!="refs/heads/main":
        raise ValueError("wrong repository or ref")
    if not re.fullmatch(r"[1-9][0-9]{0,9}",code) or not re.fullmatch(r"[0-9a-f]{64}",digest):
        raise ValueError("invalid metadata")
    prefix=f"repos/{repo}"
    tag=f"android-{code}"
    name=f"DSH-Gallery-{code}.apk"
    apk=pathlib.Path("signed",name).read_bytes()
    if not 0<len(apk)<=32*1024*1024 or hashlib.sha256(apk).hexdigest()!=digest:
        raise ValueError("APK digest mismatch")
    release=api(f"{prefix}/releases/tags/{tag}")
    assets=[a for a in release["assets"] if a["name"]==name and a["state"]=="uploaded"]
    if release["draft"] or release["prerelease"] or release["tag_name"]!=tag or len(assets)!=1:
        raise ValueError("not a stable published release")
    asset=assets[0]
    if asset["size"]!=len(apk) or asset.get("digest")!="sha256:"+digest:
        raise ValueError("published asset differs")
    title=release["name"]
    if not re.fullmatch(r"Dshgallery v[0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)?",title):
        raise ValueError("unexpected release title")
    record=[dict(name=title,tag_name=tag,draft=False,prerelease=False,
                 body=release.get("body") or "",assets=[dict(name=name,state="uploaded",size=len(apk),digest="sha256:"+digest)])]
    branch="android-mirror"
    ref=f"refs/heads/{branch}"
    refs=api(f"{prefix}/git/matching-refs/heads/{branch}")
    parent=next((x["object"]["sha"] for x in refs if x["ref"]==ref),None)
    tree={}
    if parent:
        previous=api(f"{prefix}/git/commits/{parent}")
        tree["base_tree"]=previous["tree"]["sha"]
        old=api(f"{prefix}/contents/releases.json?ref={parent}")
        old_record=json.loads(base64.b64decode(old["content"]))
        old_code=int(old_record[0]["tag_name"].removeprefix("android-"))
        if old_code>int(code):
            raise ValueError("mirror is newer")
        if old_code==int(code):
            if old_record!=record:raise ValueError("mirror version already differs")
            print("Mirror metadata already matches; no changes")
            return
    def blob(data):
        return api(f"{prefix}/git/blobs","POST",{"encoding":"base64","content":base64.b64encode(data).decode()})["sha"]
    tree["tree"]=[dict(path=filename,mode="100644",type="blob",sha=blob(data)) for filename,data in [
        (name,apk),(name+".sha256",f"{digest}  {name}\n".encode()),
        ("releases.json",(json.dumps(record,ensure_ascii=False,indent=2)+"\n").encode())]]
    root=api(f"{prefix}/git/trees","POST",tree)["sha"]
    commit=api(f"{prefix}/git/commits","POST",dict(message=f"Mirror signed {title}",tree=root,parents=[parent] if parent else []))["sha"]
    if parent:api(f"{prefix}/git/refs/heads/{branch}","PATCH",dict(sha=commit,force=False))
    else:api(f"{prefix}/git/refs","POST",dict(ref=ref,sha=commit))
    print(f"Mirror source ready: {name} sha256:{digest}, commit {commit}")
    # Purge only the mutable update manifest, never immutable APKs. A CDN
    # delay must not invalidate the already verified release and raw manifest.
    try:
        url="https://purge.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/releases.json"
        with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"Dshgallery-release"}),timeout=20) as response:
            result=json.loads(response.read(16384))
        print("CDN manifest purge:",result.get("status","requested"))
    except Exception as exc:
        print("::warning::CDN manifest cache refresh unavailable; signed release and raw mirror remain valid:",type(exc).__name__)
if __name__=="__main__":main()
