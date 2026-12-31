# Sensible Soccer player

A web page that plays the Amiga version of Sensible World of Soccer on iPhone and iPad, full screen, with touch controls.

**Play:** <https://asifsatt.github.io/swos-ios-web/>

**The game is not included.** Choose your own two disks: `.scp` flux dumps or `.adf` images, or a `.zip` that holds both. They stay on your device.

## Graphics

| Mode | Picture | Motion |
|---|---|---|
| Classic | the Amiga's pixels and colours | 50 pictures a second, as made |
| HD | everything redrawn at 4 times the detail (xBR), original colours | as smooth as the screen |
| Enhanced | HD with real grass, floodlights, soft shadows, richer colours, and drawings in between the players' own | as smooth as the screen |

During a match the page draws the pitch and the players itself, from the game's own memory, so it can show more of the pitch than the Amiga did and move things by parts of a pixel. Replays are drawn the same way, from what the page remembers of the last 40 seconds. What it doesn't know, such as the substitutes' bench and the substitution list, is taken from the Amiga's picture and laid on top. The stick clicks into the original's eight directions, and Ball help (under Pause: light to begin with, strong or off) steers your man to meet the ball. On strong it takes over from the stick whenever you don't have a moving ball, and in his own half he cuts off the opponent who has it. The game's speed is never changed: it takes its 50 steps a second in every mode.

## Files

- `flux.js`: `.scp` to disks the emulator takes. A track with special timing is kept pulse by pulse, so an original disk passes its own check.
- `scene.js`: reads a match from the game's memory, and checks the reading against the real picture
- `stage.js`: what is on the screen, and where things are between two steps
- `morph.js`: a player's limbs between two of his drawings
- `view.js`, `screen.js`: the drawing, in WebGL 2
- `amiga.js`: the menus' buttons, for touch, and the career's bank balance
- `app.js`, `files.js`: the page, the controls and the player's files

## Controls

| | Touch | Keyboard | Gamepad |
|---|---|---|---|
| Run | slide on the left half | arrows or WASD | stick or D-pad |
| Fire | anywhere on the right half | Z, X, Space or Enter | A, B, X or right trigger |
| Menus | touch the button | arrows and Fire | stick and Fire |
| Pause | Pause | Escape | Start |

The first team you choose is yours (blue, "Player"); the next ones are the computer's (red). Press a team again to change it. A ring shows the man you control, and an arrow points to him or the ball when they are off the screen.

Under Pause: the size, place and visibility of Fire, the feel of the stick and a left-handed layout; four saved places, and the one left for the last new start; and a quick friendly between the last two teams, which is on the start page too.

Tried with an original Renegade release (disk 1 version 61, disk 2 version 60). Other versions may keep things elsewhere in memory; they then play with the Amiga's own picture.

## Run it locally

    python3 -m http.server 8000

## Licences

- `ejs/`: [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) 4.2.3, GPL-3.0
- `core/`: [PUAE](https://github.com/EmulatorJS/libretro-uae), GPL-2.0, rebuilt as described in [amiga-pocket-player](https://github.com/asifsatt/amiga-pocket-player)
- `screen.js`: from [xenon2-ios-web](https://github.com/asifsatt/xenon2-ios-web), GPL-3.0
- Everything else: GPL-3.0

Sensible World of Soccer belongs to its owners. This project is not connected with them.
