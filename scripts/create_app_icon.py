"""Regenerate the UniKit application icon using Pillow."""
from pathlib import Path

from PIL import Image, ImageDraw


folder = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
folder.mkdir(parents=True, exist_ok=True)
image = Image.new("RGBA", (512, 512))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((24, 24, 488, 488), radius=116, fill="#005fcc")
draw.rounded_rectangle((126, 126, 386, 386), radius=75, outline="white", width=36)
draw.rounded_rectangle((217, 210, 295, 302), radius=23, fill="#bad9ff")
icon = image.resize((256, 256), Image.Resampling.LANCZOS)
icon.save(folder / "icon.png")
icon.save(folder / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
