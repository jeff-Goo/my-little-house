# House relay on a Hong Kong VPS

Use a fresh, dedicated Ubuntu 24.04 server with systemd and a directly assigned public address. This template assumes no NAT. Point your DNS name at the server. Publish an IPv6 record only if IPv6 works end to end.

## Install

1. Keep administrative access open. At the provider and host firewalls, allow TCP 80 and 443 for Caddy. Keep TURN ports closed until configuration is complete. Never expose TCP 8790.
2. Copy the reviewed `arcade/`, `server/` and `deploy/hk-vps/` trees to the VPS, preserving their relative locations. Keep saves, personal media and secrets out of the web tree.
3. From the project root, replace the example name and run the following command.

   ```sh
   sudo bash deploy/hk-vps/setup-ubuntu.sh yourdomain.example
   ```

The installer rejects example names and existing configurations. It installs distribution packages, copies the app to `/opt/house`, generates a random 32-byte key and writes it to both `/etc/house-relay.env` and `/etc/turnserver.conf`. Keep both files private. No npm install is needed.

## Verify

- Check `systemctl is-active house-relay coturn caddy` and `curl -fsS https://yourdomain.example/healthz`. Expect three active services and `{"ok":true}`.
- Check `sudo ss -lntup` for the relay on loopback only. Caddy proxies HTTPS and WebSocket upgrades at `/ws`. Leave access, request debugging and TURN traffic logs off. Invite links and signaling data are sensitive.
- Open UDP and TCP 3478 plus UDP 49160–49259 on both firewalls. This template offers TURN over UDP and TCP with UDP allocations. It does not configure TURN over TLS.
- Open `https://yourdomain.example/arcade/` on two different networks. Create a room, admit the guest and test voice with relay-only mode enabled. Verify the selected candidate type is relay without copying candidate details or invite URLs into logs.

Anyone able to create a room can obtain temporary credentials. Limit access to the intended audience at the network edge and monitor bandwidth. Credentials expire with the invitation. To rotate the key, update both installed files with the same new random hex value and restart coturn and house-relay during a maintenance window. Restarting the relay closes active rooms.
