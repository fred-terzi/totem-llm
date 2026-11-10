# Outputs
output "droplet_id" {
  value       = digitalocean_droplet.totem.id
  description = "DigitalOcean Droplet ID"
}

output "droplet_name" {
  value       = digitalocean_droplet.totem.name
  description = "Droplet name"
}

output "droplet_public_ip" {
  value       = digitalocean_droplet.totem.ipv4
  description = "Public IPv4 address (SSH in here)"
}

output "droplet_private_ip" {
  value       = digitalocean_droplet.totem.ipv4_floating
  description = "Private IPv4 address"
}

output "droplet_size" {
  value       = digitalocean_droplet.totem.size
  description = "Droplet size slug"
}

output "firewall_id" {
  value       = digitalocean_firewall.totem.id
  description = "Firewall ID"
}

output "ssh_key_id" {
  value       = digitalocean_ssh_key.fred.id
  description = "DO SSH key ID"
}
