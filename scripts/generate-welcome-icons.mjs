// Regenerate only when the two public PNGs change. Sharp ships with Next.js.
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const icons = {};
for (const name of ["home", "members"]) {
  const png = await readFile(new URL(`../public/ui-icons/sprout/${name}.png`, import.meta.url));
  const webp = await sharp(png).resize(96).webp({ quality: 75 }).toBuffer();
  icons[name] = `data:image/webp;base64,${webp.toString("base64")}`;
}
await writeFile(new URL("../app/welcome-icons.json", import.meta.url), JSON.stringify(icons, null, 2) + "\n");
