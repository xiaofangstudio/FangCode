# Effects and transitions library

Pick techniques by what the audience should follow. A convincing chain might follow one traveling reflection across three materials, or one circular void across three worlds. Each row offers a possible shot and an exit. Invent alternatives when the recording suggests something better.

## 1. Industrial design and optical detail

| Technique | Choreography | Handoff |
| --- | --- | --- |
| Machined phone orbit | Rake a narrow softbox across the rail. Roll from a side sliver to the front glass, brake at three quarters, then allow the screen animation to catch up. | A moving highlight escapes the bevel as a line. |
| Lens stack | Build concentric barrels, gaskets, recessed pupils, and tinted internal reflections. Rack focus through their depth. | The innermost ring becomes a tunnel mouth. |
| Exploded assembly | Separate the glass, emissive panel, frame, and rear plate along local normals. Stagger their return with decreasing delay. | Continue through the last plane into its pixel lattice. |
| Live interface | Render an original graphic to screen UVs under a glass layer. Use the verified display opening as a cue for the main gesture. | Magnify the pill until it becomes a physical slot. |
| Glass slab | Refract a striped environment through a rounded solid. Let edge distortion reveal its thickness before rotating it. | Reassemble the displaced stripes as a folded fan. |
| Chromatic prism | Split a white beam into a narrow spectral fan with slight channel-dependent refraction. Let the colors reunite on impact. | One band expands into a solid field. |
| Caustic sweep | Move a focused light pattern over a matte surface as a transparent object passes above it. Keep its motion tied to the object. | A cusp sharpens into a drawn contour. |

### Phone construction notes

Start with the [current model reference workflow](iphone.md). Derive the shell, raised camera assembly, lens centers, and button positions from the selected model. Use separate radii for the plan-view corners and the small edge bevel. Inset the screen evenly along the rounded outline. Recess the display beneath the cover glass, keep camera rings proud of the back, and check the side buttons at grazing angles. Cull hidden faces. Check that the display disappears behind the chassis during a turn.

Light with a broad key, a grazing strip, and dark flags that carve readable bands in reflective metal. Move either the object or the reflection rig enough to reveal curvature. Stage a clean silhouette against a contrasting field before a macro crop. If a camera flies through a lens, project the actual lens center every frame and aim the camera there before accelerating.

## 2. Particle choreography and simulation

| Technique | Choreography | Handoff |
| --- | --- | --- |
| Surface release | Sample points on a visible mesh by triangle area. Detach them in a wave following a moving light. Inherit surface velocity. | The final solid edge persists as a strand. |
| Curl flow | Advect points through the curl of a smooth noise field. Increase eddy size as the camera approaches. | A coherent current unwinds into a ribbon. |
| Vortex with a quiet core | Combine tangential speed, radial attraction, and axial drift. Leave a hole large enough to read at thumbnail size. | Match the hole to a camera pupil. |
| Target formation | Assign points to a contour, glyph, or new solid by spatial order. Ramp a damped spring toward each target. | Freeze the final contour into a solid extrusion. |
| Flocking | Blend local separation, alignment, and cohesion. Send the leader around an obstacle to split and reunite the mass. | The two streams braid into a helix. |
| Granular collision | Launch beads with varied radii against a hidden collider. Use contact shadows, rolling drag, and diminishing rebounds. | Their resting pile reveals the collider in negative space. |
| Magnetic filings | Align short instanced strokes to a vector field around two moving poles. Reverse one pole on an accent. | Field lines compress into a fingerprint. |
| Light trails | Extrude short velocity-aligned strips with tapered age and bounded exposure. Let fast particles leave longer marks. | Parallel trails straighten into scan lines. |

Keep particle IDs stable. For a transition, map source points to targets once, store the mapping, and animate its influence. Sort by angle around a shared center for rings or by spatial locality for dense forms. Mix large near silhouettes with fine distant grains and let geometry occlude the stream. A silhouette that reads in monochrome survives the addition of glow.

## 3. Procedural solids, fields, and surfaces

| Technique | Choreography | Handoff |
| --- | --- | --- |
| Signed-distance union | Blend rounded solids with a smooth minimum. Animate the blend radius so bridges thin and snap on a kick. | The released droplet becomes a sphere. |
| Liquid metal | Use surface tension, reflective lighting, and a short oscillation after contact. Let the reflection move faster than the silhouette. | A flat patch resolves into phone glass. |
| Isosurface scan | Move a plane through a changing volume. Trace intersections as nested luminous loops. | One loop rises from the plane as a physical wire. |
| Instanced wave | Phase the rotation of fins by distance to an impact point. Expose a contrasting back face at the crest. | Edge-on fins become a barcode. |
| Reaction diffusion | Evolve a seeded two-species pattern across a continuous surface and reveal it through grazing light. | Pull back from the cells to reveal a textured object. |
| Voronoi fracture | Open seams from a chosen impact site. Delay distant cells, keeping their normals and roughness coherent. | A shard rotates into a fresh full-frame plane. |
| Twisted ribbon | Sweep a thin profile along a curve with a stable moving frame. Modulate twist and tension. | Use its broad reverse face as an occluder. |
| Cloth pressure | Push a hidden volume through taut cloth. Release the constraints in sequence so folds follow the bass decay. | A ridge traces the edge of the next solid. |
| Interference | Superpose waves from two moving emitters. Hold the camera until the nodes become visible. | A stationary node becomes the pivot of the next move. |

## 4. Graphic counterpoint

| Technique | Choreography | Handoff |
| --- | --- | --- |
| Contour echo | Repeat an offset silhouette at increasing distances and delay each copy by a few frames. | Last copy closes around a 3D object. |
| Halftone depth | Modulate dot size by lit surface value. Freeze the grid in object space to prevent crawling. | Individual dots lift from the page as beads. |
| Kinetic type | When words belong in the brief, push tracking, width, and depth in sequence. Hold the readable pose. | Enter a letter's counter as a portal. |
| Slit scan | Sample successive strips from a bounded time history of a moving subject. Collapse the delay back to zero. | The final strip becomes a reflected edge. |
| Parallax cut paper | Stack die-cut planes with visible thickness and contact shadows. Move the camera obliquely through the layers. | A cutout frames the next object exactly. |
| Optical moire | Rotate two sparse line screens at slightly different rates. Supersample and check the encoded output for flicker. | Align the screens to expose a single clean grid. |
| Ink displacement | Drive pigment fronts with low-frequency flow and fine edge breakup. Preserve a recognizable negative shape. | The dry boundary becomes a physical coastline. |
| Polar remapping | Unwrap a radial pattern along a moving seam. Place the seam behind a passing object. | Concentric ridges become parallel rails. |

## 5. Editing moves

Choose the edit while laying out both shots. Use coordinates normalized to the frame, and measure apparent size in units of frame width.

- **Registered cut.** Record center, diameter, rotation, and travel of a shape at the cut. Fit the incoming object to that projection. For a circle, begin with the same center and radius, then change its physical scale dramatically after the cut.
- **Momentum cut.** Let a fast object exit in one shot. Start the next shot with its successor at the predicted screen position one frame later. Match the direction and approximate pixel speed before changing acceleration.
- **Occlusion wipe.** Let a foreground edge overtake the lens. Replace the hidden world behind the advancing mask, with the same edge continuing past the cut.
- **Through-surface move.** Render a second scene into a screen, lens, or opening. Match its virtual camera to the full-frame camera at the instant the border leaves view.
- **Focus exchange.** Place the next shape out of focus behind the current subject. Transfer focus while the foreground moves away. Preserve the depth order.
- **Shape relay.** Pass the same curve through a highlight, a path of moving points, and a solid extrusion. Share the actual curve data to prevent drift.
- **Rhythmic montage.** Cut between two or three radically different materials on selected drum hits. Lock one graphic invariant while increasing the difference elsewhere. Follow the burst with a longer readable shot.
- **Negative-space reveal.** Move the surrounding mass first. Allow the viewer to discover the next silhouette in the hole before filling it.

### Check the seam

For a cut at frame `k`, compare `k-1` and `k` side by side. Overlay them at half opacity. Where the anchor moves, advance it by one frame of velocity before comparing. For a continuous transition, also inspect the approach and departure at quarter speed. If the eye has to search, simplify the background, correct the projection, or shift the edit to the instant of clearest alignment. Only the focal feature needs to match.
