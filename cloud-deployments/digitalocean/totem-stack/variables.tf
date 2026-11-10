# =====================================================================
# Variables
# =====================================================================

variable "do_api_token" {
  description = "DigitalOcean Personal Access Token. Set via TF_VAR_do_api_token env var (sourced from ../terraform/.env)."
  type        = string
  sensitive   = true
}

variable "ssh_public_key" {
  description = "Public SSH key (Fred's ed25519) to register with DO. Passed via tfvars or TF_VAR_ssh_public_key."
  type        = string
}

variable "region" {
  description = "DO region. Locked: fra1 (Frankfurt) per migration plan."
  type        = string
  default     = "fra1"
}

variable "droplet_size" {
  description = "Droplet slug. fra1 offers Intel variants only. Default s-2vcpu-4gb-intel ($28/mo, 80GB SSD)."
  type        = string
  default     = "s-2vcpu-4gb-intel"

  validation {
    condition     = contains(["s-2vcpu-2gb-intel", "s-2vcpu-4gb-intel", "s-4vcpu-8gb-intel"], var.droplet_size)
    error_message = "fra1 options: s-2vcpu-2gb-intel ($21), s-2vcpu-4gb-intel ($28), s-4vcpu-8gb-intel ($56)"
  }
}

variable "allowed_ssh_ip" {
  description = "Public IP allowed to SSH in. Rotate if it changes."
  type        = string
  default     = "47.166.38.213"
}

variable "enable_spaces" {
  description = "Set to true to let Terraform create the Spaces buckets. Set to false if you've already created them in the UI."
  type        = bool
  default     = false
}
