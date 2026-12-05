# PICO-8 UI framework (atomic design)

Reusable menu/HUD toolkit. Include in any cart, add plugins, drive it from `_update`/`_draw`.

```
#include ui/core.lua
#include ui/atoms.lua
#include ui/molecules.lua
#include ui/organisms.lua
#include ui/templates.lua
#include zwoft/plugin.lua   -- plugins (domain data, pages)
#include ui/pages.lua       -- built-in settings page, after plugins
```

| Layer | Table | Examples |
|---|---|---|
| Atoms | `A` | `box` (rounded, corner sprite), `icon`, `text`, `bar`, `chip`, `dot`, `glass` |
| Molecules | `M` | `card`, `button`, `row`, `stat`, `tab`, `tile` |
| Organisms | `O` | `header`, `topbar`, `tabbar`, `list`, `buttons` |
| Templates | `T` | `screen`, `tabs`, `dialog` |
| Pages | `ui.p` | `{init(s,a), update(s), draw(s), modal, dark, raw}` |

- **Colours:** only the role globals (`BG CARD SEL TXT SUB ACC ...`) are used. Edit `ui.themes` in `core.lua` to retheme (0-15 or 128-143).
- **Plugins:** `ui.use{a=,m=,o=,t=,p=,ico=,cfg=}`. Registering an existing name overrides it.
- **Settings:** `cfg` defs `{key,name,slot,lo,hi,step,def,labels,icon}`; read with `ui.get(key)`, write with `ui.set`. The settings page is generated from them.
- **Sprites:** slots 1-12 icons (drawn in colour 7), 13 corner shape (set at load). Add icons via `ico={name=slot}`.

## Overlay over a host app

```lua
function _update60()
 if ui.active() then ui.update() else game_update() end
end
function _draw()
 game_draw()
 ui.draw()            -- draws pages on top, resets clip/fillp
end
-- open a menu:  ui.open("pause")   close: ui.back()
-- hooks:        ui.on("cfg",function(k,v) ... end)
```

`ui.draw` applies the theme via the screen palette, so the whole frame uses it. Call `pal()` in the host if it needs its own palette.

## Nachtrag
- Atoms: `A.big(txt,x,y,c)` (2x Ziffern, x = Mitte), `A.shade`/`A.glass` (Paletten-Remap).
- Rollen `HILL`, `SKIN`; Themes sind Rollen -> Farbe (0–15 und 128–143).
- Seitenfeld `fps=30|60`: Router zeichnet sonst nur bei `ui.dirty` bzw. jeden 2. Frame.
- Settings-Flags liegen bei Slot+40; Slots siehe `pico8_menus_userflows.md` §13.
- Multi-Cart: Carts binden `ui/*` + `zwoft/common.lua` + je eine Datei (`menu`, `ride`, `summary`) ein, siehe `pico8_menus_userflows.md` §14.

`ui.load(cart,param)`: Dither-Fade aus, dann `load`; neuer Cart blendet ein (`ui.fi`). Transparenz-Flag fuer `fillp` ist `+.5`.
