# Fill the run map's empty space with agents, and move the map

In a run's window, the agents of a harness went in one row that only grew to the right: with eight subagents the harness's own agent was already outside the area. The area could only be scrolled, over a stage of at least 3000 by 2000 pixels, and dragging its background did nothing.

- **The agents fill the area.** [`layoutMap`](../../web/public/agent-tree.js) puts each harness's tree in the nearest empty space of the area with room for it, and wraps it in rows to that space's width. The canvas lays it out again when it changes size. What does not fit goes on downward only, in the order of launch, so that one subagent more of the harness's own agent moves none of those already there. The workflow's nodes are the user's and are never moved. An area smaller than the workflow opens on its first harness, where the agents come in.
- **One line per agent that launched others**, along the rows, replaced the two arrows between every two boxes: straight arrows would have passed under the rows between them.
- **The map moves** by dragging its background; the wheel, touch, and the keys are the browser's own scrolling, for which the canvas now takes the focus. The workflow editor's canvas has no such dragging to share, and was left as it is.
- **What is looked at stays.** Once the user has moved the map, a new layout keeps the node or agent nearest the middle, or the selected one in sight, in its place. The map does not follow the newest agent: the journal says what is happening now. Boxes are kept between layouts, so one that has the keyboard's focus keeps it.
- The pulse of a node or an agent at work stops when the system asks for reduced motion.

Left for later: with hundreds of finished agents the map is quick but long (300 subagents in an area of 657 by 611 pixels are about 7,700 pixels high). Drawing the finished ones smaller would shorten it.
