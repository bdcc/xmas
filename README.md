# Light Pegs

A glowing Christmas peg board in the browser. **[Open it](https://bdcc.github.io/xmas/)**, draw a picture or write a message in lights, and press **Share** to send it as a link or save it as an image.

The whole drawing travels inside the link. Nothing is uploaded or stored on a server.

![Santa made of glowing pegs](src/preview.png)

## Run it

| What | How |
|---|---|
| Just the board, offline | Open `index.html` |
| A party on your own Wi-Fi | `npm install`, then `npm run party`. Phones scan the code on the big screen |

In a party, guests draw on their phones and send their pictures to the big screen.

## Build

- `npm run build` writes `index.html` and `draw.html`.
- `npm run build:site` writes `docs/` for GitHub Pages, using the address in `site.config.json`.

## Optional: parties over the internet

The published site does not use this. With a relay, the site also gets a **Start a party** button, a `/tv` page and a `/draw` page.

`relay/` is a small Cloudflare Worker that carries drawings from phones to the screen. It needs Node 22.19 or newer.

    cd relay
    npm install
    npx wrangler login
    npm run deploy

Put the address it prints in `site.config.json` as `relay`, set `ALLOWED_ORIGIN` in `relay/wrangler.jsonc` to your site, and run `npm run build:site`.

Anyone with a party code can send a drawing, and it shows without approval. Names and drawings stay in the relay until the party ends, or for a day after its last use.

To switch phone drawing off, run `npm run take-down` in `relay/`. The rest of the site keeps working.

## Credits

Built with [three.js](https://threejs.org) (MIT), [fflate](https://github.com/101arrowz/fflate) (MIT) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT). Lettering is [Pacifico](https://fonts.google.com/specimen/Pacifico) (SIL Open Font License 1.1).
