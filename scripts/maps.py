"""Create local display images and description proof strips from the supplied JPEGs."""
import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)
index = json.loads((ROOT / "地图索引.json").read_text())
bounds = {1: (720, 245, 2800, 2930), 2: (80, 310, 2740, 2950),
          3: (460, 510, 3520, 2740), 4: (535, 455, 3950, 2870),
          6: (470, 510, 4020, 2690)}
# Coordinates here are read from the source photograph. Each entry gives
# the left and right endpoints of the top and bottom lines of the code body.
tables = {
    2: ((2708, 1019), (3590, 1025), (2706, 2264), (3588, 2267), 12),
    4: ((2847, 1217), (3562, 1217), (2845, 2524), (3603, 2542), 15),
}
result = {}
for number, sheet in enumerate(index["sheets"], 1):
    source = Image.open(ROOT / sheet["image"]).convert("RGB")
    crop = bounds.get(number, (0, 0, *source.size))
    image = source.crop(crop)
    image.thumbnail((1680, 1680))
    image.save(ASSETS / f"sheet-{number}.jpg", quality=85, optimize=True)
    result[str(number)] = {"bounds": crop, "size": image.size}
    if number not in tables:
        continue
    tl, tr, bl, br, rows = tables[number]
    codes = sheet.get("orderedCodes", sheet.get("controlCodes"))
    for i, code in enumerate(codes):
        def point(top, bottom, fraction):
            return tuple(round(a + (b - a) * fraction) for a, b in zip(top, bottom))
        a = point(tl, bl, i / rows)
        b = point(tr, br, i / rows)
        c = point(tr, br, (i + 1) / rows)
        d = point(tl, bl, (i + 1) / rows)
        strip = source.transform((360, 52), Image.Transform.QUAD, (*a, *d, *c, *b), Image.Resampling.BICUBIC)
        strip.save(ASSETS / f"proof-{number}-{code}.jpg", quality=84)
(ASSETS / "geometry.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
icon = Image.new("RGB", (1024, 1024), "#183a2c")
draw = ImageDraw.Draw(icon)
draw.ellipse((186, 186, 838, 838), outline="#e5edcc", width=26)
draw.polygon(((615, 310), (570, 570), (310, 714), (450, 452)), fill="#d9f478")
draw.polygon(((310, 714), (450, 452), (570, 570)), fill="#f9ffee")
icon.save(ASSETS / "icon.png")
