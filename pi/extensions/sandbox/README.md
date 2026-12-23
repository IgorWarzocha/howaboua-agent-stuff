# Pi Sandbox

Small virtual machines on your own computer, run by your agent. It can install things, break things and start servers in there, and your files stay out of it.

They keep running when you close Pi, and come back with their disk as you left it.

```sh
pi install npm:@howaboua/pi-sandbox
```

You need Node.js 24 or newer, QEMU with `qemu-img`, and KVM on Linux or HVF on macOS. Tested on Linux x86_64. macOS should work but hasn't been tried here.

Built on [Gondolin](https://github.com/earendil-works/gondolin) by [Earendil](https://github.com/earendil-works). Thanks to the Amp team for the inspiration.

## Start an environment

The machine inside needs Python 3. Choose Gondolin assets containing the tools your environment needs. This package ships no images or image recipes. Set `image` in the YAML to use your own Gondolin assets directory.

Create `sandbox.yaml` in your project:

```yaml
version: 1
profile: small
diskGiB: 60
workspace: /workspace
setup:
  - printf 'Hello from the guest\n' > /workspace/index.html
services:
  web:
    command: python3 -m http.server $PORT --bind 127.0.0.1
    health: /
    preview: true
```

Ask the agent to create an environment named `demo` from `sandbox.yaml` and open its preview. You get a link to open in a browser on the same machine. Previews are unauthenticated and reachable by other processes on that host. A localhost URL from a remote host is not a browser-accessible remote link. Public exposure, remote authentication, and cloud hosting are deliberately outside this package.


## Keep, reopen or remove

Just ask.

- **Stop** saves the disk. **Start** boots it again and restarts its services. Running programs don't survive that, files and installed packages do.
- **Destroy** deletes the disk for good. The agent has to repeat the name to do it.
- **Prepare** saves a ready-made template, so the next one starts with everything installed. Never put passwords or keys in a template.

If your computer crashes, you get the disk from the last proper stop.

## What it can reach

Nothing, at first. Your files, keys and logins aren't shared, and the internet is blocked. Allow the sites it needs:

```yaml
network:
  allowedHosts:
    - registry.npmjs.org
```

## Look inside

`/sandbox <name> [user]` gives you an SSH command for a terminal in the machine. It needs OpenSSH and Gondolin's `sandboxssh` in the image. Logins you make in there stay on its disk, unencrypted.

## Good to know

- Previews have no password. Every program on your computer can open them.
- Disks grow as they fill up. The size you set is a limit, not a reservation.
- Removing the extension doesn't remove your machines. Stop or destroy them first.
- Everything lives in `~/.local/state/pi-sandbox`. Set `PI_SANDBOX_HOME` to move it.

The [reference](./docs/reference.md) covers sizes, services, health checks, previews and what to do when something won't start.
