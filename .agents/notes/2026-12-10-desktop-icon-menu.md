# Add a right-click menu to desktop icons

- A right click on a desktop icon now opens the same context menu as the rest of the interface ([`web/public/menu.js`](../../web/public/menu.js)), from [`web/public/desktop.js`](../../web/public/desktop.js). Every icon offers **Open**, which does what a double click does.
- A run's icon also offers the buttons its run window has on while the run is in progress: **View**, **Pause** or **Resume**, **Restart**, and **Stop**. **Launch** and **Save** stay in the run window, since they are off for a run in progress or need its form.
- The empty desktop keeps its menu, **Arrange Icons**; no new desktop actions were added.
