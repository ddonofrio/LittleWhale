# Move the window close button into the cut corner

- The close button of every window is no longer a square set in from the corner. It fills the corner beside the window's cut: a right triangle whose long side lies along the cut and whose right angle points into the bar, with the X at the triangle's center ([`web/public/desktop.css`](../../web/public/desktop.css)). Its size follows the window's `--cut`, so the long side meets the border.
- The triangle is a `clip-path`, so clicks just outside it reach the bar and drag the window.
- The window cut grew from 22 to 32 pixels, so the close triangle, which follows it, is easier to hit; the bottom-left cut grows with it.
