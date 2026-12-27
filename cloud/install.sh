#!/bin/bash
# Run as root on a dedicated Ubuntu VM, from the unpacked release.
set -euo pipefail
umask 077
host=${1:?Provide the public IPv4 address}
python3 -c 'import ipaddress,sys; assert ipaddress.IPv4Address(sys.argv[1]).is_global' "$host"
apt-get update
apt-get install -y python3-venv openssl
id turnwise >/dev/null 2>&1 || useradd -r -m -d /srv/turnwise -s /usr/sbin/nologin turnwise
root=/srv/turnwise
install -d -o root -g turnwise -m 0750 "$root" "$root/training"
install -d -o turnwise -g turnwise -m 0700 "$root/mobile_state" "$root/knowledge"
install -m 0640 -g turnwise *.py *.js admin.html rules.json requirements.txt "$root/"
install -m 0640 -g turnwise training/privacy.tsv "$root/training/"
install -m 0644 cloud/turnwise.service /etc/systemd/system/
cd "$root"
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
chmod -R g+rX .venv
chgrp -R turnwise .venv
if [[ ! -f mobile_state/employee.key ]]; then
 openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 -subj "/CN=$host" -addext "subjectAltName=IP:$host" -keyout mobile_state/employee.key -out mobile_state/employee.crt
 echo "$host" > mobile_state/cloud-host
 chown turnwise:turnwise mobile_state/{employee.key,employee.crt,cloud-host}
fi
grep -Fxq "$host" mobile_state/cloud-host || exit 1
runuser -u turnwise -- .venv/bin/python -B train_privacy_cloud.py
systemctl daemon-reload
echo 'Ready for credentials. Service has not been started.'
