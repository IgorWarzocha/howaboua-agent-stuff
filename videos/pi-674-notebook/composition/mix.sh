set -eu
cd "$(dirname "$0")"
ffmpeg -loglevel error -y -i assets/music.mp3 -i assets/thud.ogg -i assets/click.ogg -filter_complex '
[0:a]atrim=0:37.1,volume=0.60,afade=t=in:d=0.12,afade=t=out:st=35.5:d=1.55[bed];
[1:a]volume=0.86,asplit=5[a][b][c][d][e];
[a]adelay=270:all=1[aa];[b]adelay=8730:all=1[bb];[c]adelay=13110:all=1[cc];[d]adelay=19640:all=1[dd];[e]adelay=32740:all=1[ee];
[2:a]volume=0.32,asplit=6[f][g][h][i][j][k];[f]adelay=4640:all=1[ff];[g]adelay=5190:all=1[gg];[h]adelay=5740:all=1[hh];[i]adelay=17470:all=1[ii];[j]adelay=21830:all=1[jj];[k]adelay=24010:all=1[kk];
[bed][aa][bb][cc][dd][ee][ff][gg][hh][ii][jj][kk]amix=inputs=12:normalize=0,alimiter=limit=0.9:level=false' -ar 48000 -ac 2 assets/mix.wav
