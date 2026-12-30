"""One-time owner setup. Run interactively in a trusted private terminal, never in Actions."""
import base64
from getpass import getpass
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys

REPO = "Mr-Y-LYB/dsh-lan-gallery"
ENV = "android-release"
API = f"repos/{REPO}/environments"
KEY = "DSHGALLERY_KEYSTORE_BASE64"
PASSWORD = "DSHGALLERY_STORE_PASSWORD"
CERT = "DSHGALLERY_CERT_SHA256"

def gh(*args, data=None):
    return subprocess.check_output(["gh", *args], input=data).decode().strip()

def api(path, body=None):
    args = ["api", path]
    if body is not None:
        args += ["--method", "PUT" if path.endswith("/"+ENV) else "POST", "--input", "-"]
    return json.loads(gh(*args, data=json.dumps(body).encode() if body is not None else None))

def main():
    if os.environ.get("CI") or not sys.stdin.isatty():
        sys.exit("只能在私有交互终端运行")
    os.umask(0o077)
    if gh("api", "user", "--jq", ".login") != REPO.split("/")[0]:
        sys.exit("请使用仓库所有者的 GitHub 账号")
    if not api("repos/"+REPO)["permissions"]["admin"]:
        sys.exit("需要仓库管理员权限")
    env_url = f"{API}/{ENV}"
    # Existing environments are never relaxed or replaced.
    configs = api(API+"?per_page=100")
    if configs["total_count"] > 100:
        sys.exit("请先手动核实环境配置")
    if not any(e["name"] == ENV for e in configs["environments"]):
        api(env_url, {"deployment_branch_policy":{"protected_branches": False,"custom_branch_policies":True}})
    policy = api(env_url).get("deployment_branch_policy") or {}
    if not policy.get("custom_branch_policies"):
        sys.exit("请将 android-release 限制为 Selected branches and tags，仅添加 main 分支，再重试")
    rules_url = env_url + "/deployment-branch-policies"
    rules = api(rules_url)
    if not rules["total_count"]:
        api(rules_url, {"name":"main","type":"branch"})
        rules = api(rules_url)
    items = rules["branch_policies"]
    if rules["total_count"] != 1 or items[0]["name"] != "main" or items[0].get("type","branch") != "branch":
        sys.exit("环境未限制到 main 分支，已停止")
    target = ["--repo",REPO,"--env",ENV]
    secrets = json.loads(gh("secret","list",*target,"--json","name"))
    variables = json.loads(gh("variable","list",*target,"--json","name,value"))
    existing = {s["name"] for s in secrets}
    pin = next((v["value"] for v in variables if v["name"]==CERT), None)
    if {KEY,PASSWORD} <= existing and pin:
        sys.exit("签名已配置，无需重复初始化。请在 Actions 中选择仅签名验证。")
    if (KEY in existing or PASSWORD in existing) and not pin:
        sys.exit("检测到已有签名，未找到证书指纹。请手工核实，避免覆盖。")
    folder = Path.home()/".dshgallery-owner"
    folder.mkdir(mode=0o700,exist_ok=True)
    store = folder/"dshgallery.p12"
    if pin and not store.is_file():
        sys.exit("环境已经绑定证书。请把个人备份恢复至 "+str(store))
    print("密钥保存在",store)
    print("请使用密码管理器保存独立的高强度口令。请勿发送给任何人。")
    pwd = getpass("输入至少 20 位随机英文字母、数字或符号作为密钥口令，已有密钥则输入原口令：")
    if len(pwd)<20 or not pwd.isascii() or not pwd.isprintable() or pwd.strip()!=pwd:
        sys.exit("口令格式不合要求")
    def keytool(*args):
        return subprocess.check_output(["keytool",*args,"-keystore",str(store),"-storetype","PKCS12",
            "-alias","dshgallery","-storepass:env","KEY_PIN"],env={**os.environ,"KEY_PIN":pwd})
    if not store.exists():
        if getpass("再次输入口令：") != pwd:
            sys.exit("两次输入不一致")
        keytool("-genkeypair","-keyalg","RSA","-keysize","3072","-validity","12000",
                "-dname","CN=Dshgallery Android")
    digest = sha256(keytool("-exportcert")).hexdigest()
    if pin and digest != pin:
        sys.exit("签名与仓库记录不一致，已停止")
    print("公开证书 SHA-256",digest)
    print("请先从上面的路径下载加密的 p12 文件到安全位置，和口令分别保存。不要放到仓库内。")
    if input("确认已备份并要配置 GitHub 签名，请输入 BACKED-UP：") != "BACKED-UP":
        sys.exit("未写入签名配置。保留私有文件，稍后可再次运行")
    if not pin:
        gh("variable","set",CERT,*target,"--body",digest)
    if KEY not in existing:
        gh("secret","set",KEY,*target,data=base64.b64encode(store.read_bytes()))
    if PASSWORD not in existing:
        gh("secret","set",PASSWORD,*target,data=pwd.encode())
    print("已完成。请在 Actions 中先仅签名测试，核对证书后再决定发布。")

if __name__=="__main__":
    main()
