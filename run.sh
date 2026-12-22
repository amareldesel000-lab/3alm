#!/bin/bash
export MYSQL_PORT=3307
cd /workspace/3alm/src
LIST="api payments manual trust qr email google adminemail admindelete pagination suggest notify push chat layout pwa community-schema community-players community-teams community-finder community-challenges community-matches community-messaging community-notify community-prefs community-jobs community-reviews owner-stats admin-community offline plans paymob-only paymob-missing login-otp finalization.test review-3.5.0.test"
for n in $LIST; do
  f=tests/$n.js
  case "$n" in *.test) f=tests/$n.js ;; *) f=tests/$n.test.js ;; esac
  [ -f /tmp/done.$n ] && continue
  node --no-warnings $f > /tmp/out.$n.log 2>&1
  rc=$?
  p=$(grep -cE "^PASS" /tmp/out.$n.log); fa=$(grep -cE "^FAIL" /tmp/out.$n.log)
  echo "$n rc=$rc pass=$p fail=$fa" >> /tmp/progress.log
  touch /tmp/done.$n
done
