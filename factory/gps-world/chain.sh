#!/bin/bash
# One city from start to end, in this order: chain.sh <Overture release> <work folder> <city> <EPSG of the survey> <west> <south> <east> <north>
# The box is a little larger than the one measured by kerbs.py (Québec City: -71.55 46.73 -71.13 46.95 around -71.543 46.740 -71.147 46.935).
# (kerbs.py, the hour of measuring, runs before it). lanes.pack must not hold this city's own additions yet when kerbs_pack.py starts.
set -e; cd "$(dirname "$0")"; R=$1 O=$2 N=$3 E=$4; shift 4; export OMP_NUM_THREADS=1
[ -s "$O/$N-v.parquet" ] || python3 -W ignore city.py $R $O $N "$@"
python3 -W ignore kerbs_pack.py $O $N $E; python3 lanes_add.py $O $N; python3 -W ignore kerbs_isles.py $O $N $E; python3 -W ignore isles_check.py $O $N $E
case $N in ottawa|gatineau) python3 -W ignore isles_green.py $O $N $E;; esac # surveys whose light alone does not tell grass from concrete
python3 -W ignore city.py $R $O $N "$@"; python3 -W ignore trees_road.py $O $N $E; python3 -W ignore turns.py $O $N $E; python3 borders.py; echo CHAINDONE
