# Mini Coder's commands reach the servers on this computer

Mini Coder's harness had `shellNetwork: public-only`: under the OS sandbox a command could reach public sites through the proxy and nothing on this computer. In its first run on a real project a builder wrote a script that starts the project's server and drives it, as the project's own browser tests do, and every connection to `localhost` was refused with a bare `EPERM`; the script hung for seven minutes and the run delivered nothing. The maintainer wanted the limit gone for Mini Coder.

[Its harness](../../harnesses/littlewhale/mini-coder/mini-coder.json) now has `shellNetwork: allow`, the value the Kanban teams use for the same reason. The sandbox still keeps writes inside the chat's folder and reads to that folder, the system, and the user's tools. What it no longer keeps out is a command's connection to another program on this computer or the local network, LittleWhale's own server included.
