#!/usr/bin/env bash
# First install on a dedicated, fresh Ubuntu 24.04 VPS.
set -euo pipefail
cd "$(dirname "$0")"
domain=${1:-}
if [[ $EUID != 0 || ! $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$ || $domain == *.example ]]; then
  echo 'Run as root with one lowercase public DNS name.' >&2
  exit 1
fi
for existing in /opt/house /etc/house-relay.env /etc/systemd/system/house-relay.service /etc/caddy/Caddyfile /etc/turnserver.conf; do
  if [[ -e $existing ]]; then
    echo "Existing installation found at $existing. Refusing to overwrite." >&2
    exit 1
  fi
done

apt-get update
apt-get install -y nodejs openssl caddy coturn
systemctl disable --now coturn caddy
install -d -m 755 /opt/house/server /opt/house/arcade
install -m 644 ../../server/{relay,ws-lite}.mjs /opt/house/server/
cp -R ../../arcade/. /opt/house/arcade/
chmod -R a+rX /opt/house/arcade
install -m 644 house-relay.service /etc/systemd/system/
sed "s/yourdomain.example/$domain/g" Caddyfile > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile

umask 077
secret=$(openssl rand -hex 32)
render_config() {
  # Pass the substitution script on stdin so the key stays out of argv.
  printf 's/yourdomain.example/%s/g\ns/CHANGE_ME_HEX_SECRET/%s/g\n' "$domain" "$secret" | sed -f - "$1"
}
render_config env.example > /etc/house-relay.env
install -o root -g turnserver -m 640 /dev/null /etc/turnserver.conf
render_config turnserver.conf > /etc/turnserver.conf
# Cloud VPSs (Tencent/Aliyun/AWS) sit behind 1:1 VPC NAT; tell coturn the public/private IP pair.
priv_ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)
pub_ip=${2:-$(getent ahostsv4 "$domain" 2>/dev/null | awk 'NR==1{print $1}' || true)}
if [[ -n $pub_ip && $pub_ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  if [[ -n $priv_ip && $priv_ip != "$pub_ip" ]]; then
    printf '\nexternal-ip=%s/%s\n' "$pub_ip" "$priv_ip" >> /etc/turnserver.conf
  else
    printf '\nexternal-ip=%s\n' "$pub_ip" >> /etc/turnserver.conf
  fi
fi
unset secret
systemctl daemon-reload
systemctl enable --now house-relay coturn caddy
systemctl is-active house-relay coturn caddy
