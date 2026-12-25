# HomeTree 花园彩色图标

## 工具栏补齐

photo.png、location.png、whisper.png、plus.png、microphone.png 也通过内置 Imagegen 独立生成，使用彩色calendar.png作为材质参考。

Use case: stylized-concept. Generate ONE production HomeTree mobile UI icon matching the reference icon's subtle matte ceramic 3D relief, gentle flower-garden pastel palette, front-facing orthographic view, soft upper-left light. Large simple readable silhouette at 32px. GENUINE TRANSPARENT ALPHA RGBA BACKGROUND, not a checkerboard illustration, not white. No tile, circle behind icon, frame behind icon, external cast shadow, text, letters, watermark, extra decorations. Icon centered and occupies 85% of square. Reference is STYLE ONLY; replace its subject entirely. Subject: 

- photo: a rounded cream photo frame containing one simple lavender mountain, pale sky blue field and small buttery yellow sun; coral pink frame edge
- location: one classic teardrop location pin in soft coral pink with a cream circular hole, subtle lavender edge
- whisper: one simple closed padlock with pastel lavender body, warm cream rounded shackle, small dark plum keyhole
- plus: one simple bold plus sign, rounded chunky arms in pastel sky blue with lavender shaded edges
- microphone: one simple upright microphone with warm peach capsule, lavender U-shaped support and a small sky blue base

最终采用用户反馈后的彩色版；保留新芽绿页面按钮，图标使用珊瑚粉、奶油黄、淡紫、浅蓝。下方记录初版与改色提示词。

## 最终改色提示词

Edit the provided HomeTree UI icon. Preserve exact silhouette, layout, transparent alpha background, subtle matte ceramic shallow 3D material and front-facing view. Change ONLY the palette to gentle varied flower-garden pastels. Delightful refined colors like petals, never neon, retain legible mid-tone edges for a warm-white app background. Do not add flowers or decoration or text. No green-dominant icon. Specific colors: 

- home: coral pink roof, warm cream walls, pale lavender door, tiny leaf pale fresh green
- calendar: buttery yellow top binding, dusty peach rings, warm cream body, lilac purple date marker
- members: three figures in distinct pastel sky blue, peach pink, and lavender clothing; warm cream faces, soft cocoa brown hair; no green faces
- profile: a soft periwinkle blue head and pale lavender shoulders, warm blush reflected highlights; no green

个人图标另经内置 Imagegen 去除棋盘格背景，保留蓝紫主体，输出真实 RGBA；四张最终图均验证含透明 alpha。

最初的四张透明 PNG 由内置 Imagegen 生成。当前 9 张图标统一导出为 160 × 160 透明 PNG，用 `node scripts/generate-family-icons.mjs` 导出按钮使用的 64 × 64 内嵌 WebP。需要重新导出时，可从 Git 提交 `87501f4` 取回 1254 × 1254 的原图。小尺寸操作图标继续使用 Heroicons。

## 生成提示词

Use case: stylized-concept. Asset type: one production UI icon for HomeTree family mobile app. Create a single isolated soft matte ceramic icon, subtle shallow 3D relief, front facing nearly orthographic, extremely simple bold readable silhouette at 28px. Fresh yellowish sprout green #b5de75 and pale cream #f8f7f3, small deep olive #293d1d details. Soft upper-left light, minimal self-shadow, no cast shadow outside object, no gloss. Centered square composition, icon occupies 80% of canvas. Genuinely transparent alpha background, no tile, no frame, no scene, no words, no lettering, no watermark. All parts solid and rounded. Subject: 

- home.png: a friendly small house with a sprout-green roof and cream body, deep olive doorway, one tiny sprout leaf on roof; family home assistant
- calendar.png: a cream calendar with sprout-green top binding and two olive rings, a single large green circular date marker; no numbers
- members.png: three simple rounded human bust silhouettes grouped closely, central pale green figure slightly larger, two cream figures behind, olive edge details; family members
- profile.png: one simple rounded human head and shoulder bust in sprout green with subtle cream highlights; no face, no enclosing circle; personal profile
