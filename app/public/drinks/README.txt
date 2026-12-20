Drop product photos here and the game uses them automatically (no code change).

Format: transparent WebP, product standing upright, 360 px tall, tight crop (about 10-20 KB each).
File names (exactly):

  red-cola-can.webp
  beer-bottle.webp
  blue-cola-can.webp
  coffee-cup.webp
  lemon-lime-bottle.webp
  orange-juice-carton.webp

If you change a file name or add a drink, also update the preload links in index.html and the
`w` (width at 360 px tall) in src/drinks.tsx.
Convert with:  ffmpeg -i in.png -vf scale=-2:360:flags=lanczos -c:v libwebp -quality 86 -compression_level 6 out.webp

Any file that is missing falls back to the drawn version, so you can add them one at a time.
Only use images you have the rights to publish.
