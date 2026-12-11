#!/bin/sh
# Install the official Thimeo MicroMPX encoder next to PILOT.
# PILOT writes MPX to hw:Loopback,0,0; the encoder reads hw:Loopback,1,0 and
# sends UDP (default 8854) to the uMPX decoder. Its web interface runs on 8571.
# The licence and the stream destination are set in that web interface.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
apt-get install -y --no-install-recommends gcc libc6-dev curl >/dev/null
mkdir -p /opt/micrompx /var/lib/micrompx
curl -fsSL -o /opt/micrompx/MicroMPX_Encoder_x64.new https://download.thimeo.com/MicroMPX_Encoder_x64
chmod 755 /opt/micrompx/MicroMPX_Encoder_x64.new
mv /opt/micrompx/MicroMPX_Encoder_x64.new /opt/micrompx/MicroMPX_Encoder_x64
gcc -O2 -shared -fPIC -o /opt/micrompx/portshim.so "$here/portshim.c" -ldl
id micrompx >/dev/null 2>&1 || useradd --system --home-dir /var/lib/micrompx --shell /usr/sbin/nologin --groups audio micrompx
chown -R micrompx:micrompx /var/lib/micrompx
install -m 644 "$here/micrompx-encoder.service" /etc/systemd/system/micrompx-encoder.service
systemctl daemon-reload
systemctl enable micrompx-encoder >/dev/null
systemctl restart micrompx-encoder
echo "MicroMPX encoder running; web interface on port 8571."
