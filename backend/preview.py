import base64
import io
import json
import sys
from PIL import Image


def jpeg(image, side, limit):
    thumb = image.copy()
    thumb.thumbnail((side, side), Image.Resampling.LANCZOS)
    while True:
        data = io.BytesIO()
        thumb.save(data, "JPEG", quality=79, optimize=True)
        if data.tell() <= limit:
            return base64.b64encode(data.getvalue()).decode("ascii")
        thumb.thumbnail((int(thumb.width * .8), int(thumb.height * .8)), Image.Resampling.LANCZOS)


with Image.open(sys.argv[1]) as src:
    rgb = src.convert("RGB")
    print(json.dumps(dict(width=rgb.width, height=rgb.height,
                          preview=jpeg(rgb, 448, 16800), tiny=jpeg(rgb, 180, 4600))))
