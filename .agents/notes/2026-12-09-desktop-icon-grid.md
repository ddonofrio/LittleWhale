# Place desktop icons on a grid and open runs that need the user

- **Grid**: a new icon takes the first free place, filling each column from the top-left down and then the next column to the right. A place is free when no icon, moved or not, covers it; run icons, taller than the step they were laid out with, overlapped before. Run labels are clamped to two lines, and **Arrange Icons** lays out run icons in the order they started ([`web/public/desktop.js`](../../web/public/desktop.js)).
- **Auto-open**: when a run's turn comes to the user, or it finishes, its window opens by itself; the wizard's run opens the wizard.
