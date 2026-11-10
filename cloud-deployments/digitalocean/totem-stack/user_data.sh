#cloud-config
# =====================================================================
# Totem Media Production — Droplet provisioning script
# Runs once on first boot via cloud-init.
# =====================================================================

# ---- 1. Swap (4 GB — headroom for WP + LLM containers) ----
swap_size_mb: 4096
swap_filename: /swapfile

# ---- 2. Base packages ----
package_update: true
packages:
  - git
  - curl
  - wget
  - htop
  - ufw
  - unattended-upgrades
  - gpg

# ---- 3. Docker + tools ----
runcmd:
  # Docker Engine (official repo — GPG keyring method for Ubuntu 24.04)
  - install -m 0755 -d /etc/apt/keyrings
  - curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  - chmod a+r /etc/apt/keyrings/docker.asc
  - echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" > /etc/apt/sources.list.d/docker.list
  - apt-get update
  - DEBIAN_FRONTEND=noninteractive apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  - systemctl enable docker
  - systemctl start docker

  # wp-cli (for DB / site management on the droplet)
  - curl -fsSL https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar -o /usr/local/bin/wp
  - chmod +x /usr/local/bin/wp

  # rclone (for Spaces backups + media sync)
  - curl -fsSL https://rclone.org/install.sh | bash

  # UFW (defense-in-depth alongside DO firewall)
  - ufw default deny incoming
  - ufw default allow outgoing
  - ufw allow 22/tcp
  - ufw --force enable

  # Health marker — used by Phase 2 verification
  - mkdir -p /var/lib/totem
  - echo "PROVISIONING_OK $(date -u +%Y-%m-%dT%H:%M:%SZ)" > /var/lib/totem/provisioned

# ---- 4. Write files ----
write_files:
  - path: /var/lib/totem/
    content: ""
    owner: "root"
    permissions: "0755"

  # Docker daemon tuning for a 4 GB droplet
  - path: /etc/docker/daemon.json
    content: |
      {
        "log-driver": "json-file",
        "log-opts": { "max-size": "10m", "max-file": "3" },
        "live-restore": true
      }
    permissions: "0644"
