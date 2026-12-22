#!/usr/bin/env python3
"""Regenerate the simple K chat icon (requires python3-pil / Pillow)."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
icons = root / "firefox/icons"
icons.mkdir(exist_ok=True)
(icons / "icon.svg").write_text('''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect x="8" y="8" width="112" height="104" rx="24" fill="#426589"/>
  <path d="M24 100v20l26-20" fill="#426589"/>
  <path d="M43 32v54M83 32L47 59l36 27" fill="none" stroke="white" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
''')
image = Image.new("RGBA", (512, 512))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((32, 32, 480, 448), radius=96, fill="#426589")
draw.polygon([(96, 400), (96, 480), (200, 400)], fill="#426589")
points = [(43, 32), (43, 86), (83, 32), (47, 59), (83, 86)]
draw.line([(172, 128), (172, 344)], fill="white", width=40)
draw.line([(332, 128), (188, 236), (332, 344)], fill="white", width=40, joint="curve")
for x, y in points:
    draw.ellipse((x * 4 - 20, y * 4 - 20, x * 4 + 20, y * 4 + 20), fill="white")
for size in (16, 32, 48, 96, 128):
    image.resize((size, size), Image.Resampling.LANCZOS).save(icons / f"icon-{size}.png")
print(f"Icons generated in {icons}")
