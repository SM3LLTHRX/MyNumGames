# Source of the first NumPlay games on Num Games

These games come from NumPlay by Mason Chen, GPL-3.0:
<https://github.com/Mason363/NumPlay/tree/a93d2c0e606dc9349880b0e8f68e3f06d10aa025> (NumPlay 1.7.0).
Full source, with the original licenses, fonts, artwork, asset generators and build scripts:
<https://github.com/Mason363/NumPlay/archive/a93d2c0e606dc9349880b0e8f68e3f06d10aa025.tar.gz>

2048 (`g2048`), Balatro, Breakout, Buckshot, Celeste, Champion Island, Chess, Crossy Road, Hollow Knight,
Minesweeper, NumBlocks, NumDrive, Portal.

## Our changes

`branding.patch` is the complete list. It adds the Num Games startup card to each game: one `#include` of
`numgames_brand.h`, one `numgames_intro();` call where the game starts, and the header in each Makefile's
dependencies. No gameplay, save or rendering code was changed. `numgames_brand.h` here is the version these
builds were made with; it draws the Handjet font (SIL Open Font License 1.1, `../Handjet-OFL.txt`).
Our repository stores text files with LF line endings, so Celeste's, Champion Island's and Hollow Knight's
`src/lzma/` files differ from upstream in line endings only; their content is unchanged.

## Rebuilding

1. Extract the NumPlay archive above.
2. At its root: `patch -p1 < branding.patch`.
3. Copy `numgames_brand.h` to `games/common/numgames_brand.h`.
4. `make -C games/<id> build` with the GNU Arm Embedded toolchain, GNU Make, Python 3 and `nwlink` 1.0.0
   (NumPlay's Makefiles fetch it with npx).

## NumDash

The NumDash files we publish (`numdash.nwa`, and `numdash-nosave.nwa` for the N0110 and N0115) were built from
Mason Chen's NumDash repository (<https://github.com/Mason363/NumDash>, GPL-3.0) as copied into Num Games on
2026-10-07. `numdash-1.0.0-source.zip` holds that source exactly, without its screenshots folder.
`numdash-nosave.nwa` is the same source built with `NO_SAVE=1` defined (see `src/platform_eadk.c`).

## License

GPL-3.0: <https://www.gnu.org/licenses/gpl-3.0.html>. The license covers the code. It does not grant rights to
the names, logos or characters of other games some of these titles refer to.
