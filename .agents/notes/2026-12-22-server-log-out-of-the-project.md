# A project's server keeps its log out of the project

The browser's advice on starting a project's own server, and Mini Checker's prompt, ended the command in `> server.log 2>&1 &`, so the first run of Mini Coder on a real repository left an untracked `server.log` in it. Both now name `$TMPDIR/server.log`: a command's `TMPDIR` is the environment's `.littlewhale/tmp`, LittleWhale's own folder.
