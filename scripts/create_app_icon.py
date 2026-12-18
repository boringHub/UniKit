"""Render the UniKit vector master using the project's Tauri CLI and Pillow."""

from pathlib import Path
from shutil import which
from subprocess import run
from tempfile import TemporaryDirectory

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "src-tauri" / "icons"
SIZES = (16, 20, 24, 32, 40, 48, 64, 128, 256)


def main() -> None:
    pnpm = which("pnpm")
    if not pnpm:
        raise SystemExit("pnpm is required to run the project's Tauri CLI.")

    # Render once at 4x the largest Windows icon, then filter each size directly.
    with TemporaryDirectory() as temp:
        run(
            [pnpm, "tauri", "icon", ICONS / "unikit.svg", "--png", "1024", "-o", temp],
            cwd=ROOT,
            check=True,
        )
        with Image.open(Path(temp) / "1024x1024.png") as master:
            master.resize((512, 512), Image.Resampling.LANCZOS).save(ICONS / "icon.png")
            master.save(ICONS / "icon.ico", sizes=[(size, size) for size in SIZES])


if __name__ == "__main__":
    main()
