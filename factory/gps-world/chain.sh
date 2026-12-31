#!/bin/bash
# One city from start to end, in this order: chain.sh <Overture release> <work folder> <city> <EPSG of the survey> <west> <south> <east> <north>
# (kerbs.py, the hour of measuring, runs before it). lanes.pack must not hold this city's own additions yet when kerbs_pack.py starts.
set -e; cd "$(dirname "$0")"; R=$1 O=$2 N=$3 E=$4; shift 4; export OMP_NUM_THREADS=1
[ -s "$O/$N-v.parquet" ] || python3 -W ignore city.py $R $O $N "$@"
python3 -W ignore kerbs_pack.py $O $N $E; python3 lanes_add.py $O $N; python3 -W ignore kerbs_isles.py $O $N $E
python3 -W ignore city.py $R $O $N "$@"; python3 -W ignore trees_road.py $O $N $E; python3 -W ignore turns.py $O $N $E; echo CHAINDONE
