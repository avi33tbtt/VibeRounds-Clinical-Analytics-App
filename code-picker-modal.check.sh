#!/bin/bash
# P5a stage 2: (starts postgres, server, seeds, runs driver, tears down)
R="$(cd "$(dirname "$0")" && pwd)"
PGB=$(ls -d /usr/lib/postgresql/*/bin)
D=/tmp/pgdata
if [ ! -d $D ]; then mkdir -p $D && chown postgres $D && su postgres -c "$PGB/initdb -D $D -A trust" > /tmp/initdb.log 2>&1; fi
su postgres -c "$PGB/pg_ctl -D $D -o '-p 5433 -k /tmp' -l /tmp/pg16.log -w start" > /dev/null 2>&1
su postgres -c "psql -h /tmp -p 5433 -c \"DROP DATABASE IF EXISTS vr\" -c \"CREATE DATABASE vr\"" > /dev/null 2>&1
cd $R
PORT=3001 AUTH_DISABLED=true IMPORT_PASSWORD=pw DB_HOST=127.0.0.1 DB_PORT=5433 DB_USER=postgres DB_PASSWORD=x DB_NAME=vr DB_SSL=false node server.js > /tmp/srv.log 2>&1 & SV=$!
sleep 6
node $R/code-picker-modal.seed.js 2>&1 | tail -5
python3 "$R/code-picker-modal.check.py" 2>&1 | tail -80
kill $SV 2>/dev/null
su postgres -c "$PGB/pg_ctl -D $D -m fast stop" > /dev/null 2>&1
