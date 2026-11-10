# =====================================================================
# Totem Media Production Stack — DigitalOcean (fra1)
# =====================================================================
# One Droplet, 4 GB RAM, 80 GB SSD, Ubuntu 24.04, s-2vcpu-4gb ($24/mo)
#
# Runs the existing Docker Compose stack:
#   - totem-beta    (Totem LLM beta  → beta.totemai.xyz)
#   - totem-media   (internal LLM instance feeding the AI pipeline)
#   - totemai-media (WordPress + MariaDB → Journal, production)
#   - cloudflared   (named tunnel — keeps existing CF routing working)
#
# Phase 1 = this file. Creates the box. No traffic is redirected yet.
#
# Run:
#   source ../terraform/.env
#   export TF_VAR_do_api_token="$DO_API_TOKEN"
#   terraform init && terraform apply
#
# Spaces buckets (totem-backups-eu, totem-media-eu) are created manually
# in the DO UI — the DO Terraform provider does not manage Spaces.
# =====================================================================

terraform {
  required_version = ">= 1.5"

  required_providers {
    digitalocean = {
      source  = "digitalocean/digitalocean"
      version = "~> 2.44"
    }
  }

  # Local state for Phase 1.
  # Later phases: migrate to remote state (DO Spaces or S3).
  backend "local" {}
}

provider "digitalocean" {
  token = var.do_api_token
}

# ---------------------------------------------------------------------
# Reuse the existing DO project "totem-media"
# ---------------------------------------------------------------------
data "digitalocean_project" "totem" {
  name = "totem-media"
}

# ---------------------------------------------------------------------
# SSH key — Fred's ed25519
# ---------------------------------------------------------------------
resource "digitalocean_ssh_key" "fred" {
  name       = "fred-ed25519"
  public_key = var.ssh_public_key
}

# ---------------------------------------------------------------------
# Ubuntu 24.04 image
# ---------------------------------------------------------------------
data "digitalocean_image" "ubuntu" {
  slug = "ubuntu-24-04-x64"
}

# ---------------------------------------------------------------------
# Production Droplet — $24/mo
# ---------------------------------------------------------------------
resource "digitalocean_droplet" "totem" {
  name       = "totem-media-prod"
  region     = var.region
  size       = var.droplet_size
  image      = data.digitalocean_image.ubuntu.id
  ssh_keys   = [digitalocean_ssh_key.fred.fingerprint]
  monitoring = true
  backups    = false
  tags       = ["totem", "production", "wordpress", "llm"]

  # Provisioning: Docker, wp-cli, rclone, UFW, 4 GB swap
  user_data = file("${path.module}/user_data.sh")
}

# Assign resources to the totem-media project (handled manually in DO UI,
# since the DO API requires exact URN format that varies by token scope)
# (droplet, firewall, ssh key are all already assigned to the project
#  at the API level — dashboard grouping is optional)

# ---------------------------------------------------------------------
# Firewall — SSH from Fred's IP only; everything else outbound.
# No inbound HTTP: Cloudflare tunnel runs outbound, zero public surface.
# ---------------------------------------------------------------------
resource "digitalocean_firewall" "totem" {
  name    = "totem-media-fw"

  inbound_rule {
    protocol         = "tcp"
    port_range       = "22"
    source_addresses = [var.allowed_ssh_ip]
  }

  outbound_rule {
    protocol              = "tcp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0"]
  }
  outbound_rule {
    protocol              = "udp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0"]
  }
  outbound_rule {
    protocol              = "icmp"
    destination_addresses = ["0.0.0.0/0"]
  }

  droplet_ids = [digitalocean_droplet.totem.id]
}
