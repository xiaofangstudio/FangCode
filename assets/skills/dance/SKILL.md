---
name: dance
description: Make code dance to background music (BGM). Direct and render beat-synced motion graphics combining bold 2D animation, multiple 3D scenes, reference-based iPhone Pro modeling, choreographed particles, and first-person flight. Use for Dance or Vibe Motion films and music-driven animation. Defaults to 3:4 portrait. Skip for dance instruction or audio-only editing.
---

# Dance

**Dance** is the theme. **Vibe Motion** means *vibe coding to dance*. Use code to choreograph graphics, materials, bodies, light, and the camera to the recording. Give them weight, footwork, accents, and moments to breathe. Render a playable film unless the user requests another stage.

Use the user's title if supplied. Otherwise use `Dance` or `Vibe Motion` for the name, file, and metadata. Skip invented poetic names, allegories, and backstories. The motion should carry the idea. Type is optional. When used, choreograph the letterforms themselves.

## Start with the music

- **Music supplied.** Use the user's attachment or specified file directly. If a referenced attachment is missing, ask them to resend it. Preserve their selection. Skip the default music setup.
- **No music supplied.** Begin with one invitation in the user's language. For example, “Upload your BGM, or choose ‘Use default’ for Fearless Funk (Slowed).” Offer upload and skip together. Give the user a chance to respond. If they skip or leave the optional upload unanswered, use the default without asking twice.
- **Default already chosen or unattended run without music.** Go straight to the bundled track.
- **Silence requested.** Bypass audio intake, analysis, and muxing. Time the film from the visual brief.

### Default music only

Use the bundled [Fearless Funk (Slowed) excerpt](assets/fearless-funk-slowed.mp3) by DR MØB & Chris Linton. Resolve it relative to this `SKILL.md`, independent of the user's computer and current working directory. It runs for 41.70 seconds and already starts at the intended point in the song. Its first decoded sample is time zero.

The Python 3 helper below prints the absolute audio path. It checks the bundled file first, then a project cache. If both are unavailable, it retrieves the exact excerpt from GitHub, checks its SHA-256 digest, and caches it under `.dance/` in the film project. A complete installation can use the track offline. Run the shell examples from the skill directory with `PROJECT` set to the absolute film project directory.

```sh
BGM="$(python3 scripts/default_bgm.py "${PROJECT:?}")"
```

If only these instructions are available, fetch the [same audio file from GitHub](https://raw.githubusercontent.com/vibe-motion/dance/3dd985bbd4295b258a067b39f4ca80ab6def46f7/assets/fearless-funk-slowed.mp3) into the project. Its SHA-256 is `0509fd78827724a0595fd99431038d023d9b72588f35fc571b78fce87e0e33b3`. If the track cannot be obtained or decoded, identify the problem and ask for a working file.

## Find the edit in the recording

- Default to the full track, **3:4 portrait, 1080 x 1440, 60 fps** for fast movement. Use 30 fps when constrained and retime from seconds. Honor requested excerpts, durations, frame rates, and formats. For a short test with no specified start, begin at zero. Keep audio at its original speed.
- Analyze the actual excerpt. The optional helper below needs Python 3, NumPy, and FFmpeg. Set `BGM` to the selected file. The example analyzes a 20-second test. Omit the trim flags for a full song. An equivalent local onset analysis also works.

```sh
python3 scripts/cues.py "$BGM" --start 0 --duration 20 --fps 60 -o "${PROJECT:?}/cues.json"
```

- Confirm the decoded `duration_s` covers the requested range. Each `events` entry gives clip-relative seconds, a zero-based frame, relative attack strength, and the dominant frequency band. Compare peaks with the half-second `rms_dbfs` envelope to find breaks and changes in density. Treat a null `grid` or `phase_s` as uncertainty.
- Find the pulse, syncopation, rests, timbre changes, and phrase boundaries. Check estimated tempo against the attacks, including half-time or double-time readings. Use the recorded transients for impact frames. A uniform grid can drift. Leave quieter beats unmarked.
- Draft a short cue sheet in the working project. For each phrase record its frame range, musical trigger, 2D or 3D setting, camera path, hero action, shutter behavior, and the specific shape or movement that crosses into the next shot. Use one timeline. For local time `t`, land the action at `round(t * fps)`. Start anticipation earlier and let the response decay afterward.
- Give different musical layers different jobs. A bass hit can stop the camera, a snare can split geometry, and a high tick can run a specular glint down one edge. Let sustained notes carry long moves. Reserve the greatest change of scale or material for a structural payoff.

## Make the code dance

Read [the direction guide](references/direction.md) before storyboarding. Choose techniques from [the effects library](references/effects.md). Treat the default as a high-energy mixed-media commission. Adapt to explicit direction, runtime, and the music.

- **Stage several worlds.** For a typical 20-second cut, aim for 8–12 distinct compositions with at least two full-frame 2D passages and three genuinely different 3D environments. Give each environment its own geometry, light, spatial scale, and action. Crops, recolors, and orbits of one asset count as one setup. Scale the density to the phrase structure. Introduce fresh scene ideas across a full song.
- **Animate in two dimensions.** Compose full-frame graphic passages with their own timing and visual punch. Try elastic letterforms, offbeat cutouts, optical patterns, or a grid whose cells dance in canon. Use snap, squash, stretch, and intentional holds. Let a flat mark acquire real volume, then later flatten a different object back into graphic form.
- **Build the latest iPhone Pro from evidence.** Before modeling, go online and follow [the product reference workflow](references/iphone.md). Verify the latest released standard Pro at run time, inspect its front, rear, side and angled product views, and compare the rendered model to them. Choreograph hardware, glass, reflections, and original screen graphics as one moving object. Let this be one scene among many.
- **Direct a particle ensemble.** Emit from a real contour or surface. Use reproducible particle identities and a force field to form a legible moving silhouette, break formation and assemble a new structure on cue. Give the swarm depth, density contrast, and a role in the edit.
- **Fly through a built environment.** Include a first-person flight with real camera translation, foreground passes, banking, a change of altitude, and a purposeful exit. Use velocity-aware motion blur on fast moves and spins. Follow [the camera and shutter notes](references/direction.md#fly-the-camera) and inspect the result at speed.
- **Surprise the viewer.** Add a spatial or material transformation that the other shots cannot deliver. Put momentum and visual contrast into the strongest section. A motion can recur across unrelated materials without forcing the same shape into every shot.

## Design the joins before polishing the shots

- Prefer a continuous handoff. Track the outgoing feature's screen position, size, direction, and speed. Start the incoming feature from that state. Examples include a lens rim opening into a vortex, a reflected strip unfolding into a ribbon, or screen pixels lifting into a swarm. Animate through the boundary so the movement has a cause.
- On a strong accent, a short montage of clean hard cuts can be more musical. Keep a visual rhyme across each cut whenever possible. For example, register a camera ring, a sun, and a circular gap in a crowd of particles at the same center and apparent diameter. Let material, scale context, or lighting jump on the beat. Compare adjacent frames with an overlay.
- Use varied timing curves, anticipation, follow-through, stagger, and a controlled settle. Keep camera inertia consistent through a move. Avoid a string of equal-length spins, opacity dissolves, or flashes that conceal disconnected shots.

## Build, screen, and finish

1. Use a renderer suited to the idea, such as Blender, WebGL with Three.js, or a custom GPU shader pipeline. Use real depth, perspective, lighting, and visibility for 3D subjects. Animate from deterministic frame time. Cache costly simulations and render to the selected frame count independently of playback speed.
2. Prototype the opening, a signature frame from each environment, the fastest flight, and the hardest transition first. Review a chronological contact sheet. If the locations look interchangeable or most shots center one turning object, restage the weakest passages before the final render. Check them at the intended aspect ratio and viewing size. Refine silhouette, contrast, materials, and the path of the viewer's eye. Preview the edit with sound before committing to an expensive render.
3. Render clean antialiased edges, directional motion blur where useful, controlled highlights, and detail that survives compression. Mux the same audio range used for the cues. Select the audio stream explicitly so embedded album art cannot become the video. Measure true peak and allow headroom for encoding with a constant gain adjustment if needed. Default to H.264 MP4, yuv420p, AAC stereo, and fast start.
4. Inspect the encoded movie. Check dimensions, frame count, duration, audible audio, start offset, and sync near the beginning, middle, and end. Step through every transition, including both sides of hard cuts. Check for clipping, temporal noise, framing errors, dropped frames, and a weak final hold. Confirm that blur follows motion, that fast passes return to sharp focus, and that the audio peak is safe after encoding. Repair and rerender any failed section.
5. Return the film, its duration and format, the music selection, and a brief account of the main visual handoffs. Identify the phone model and link the official references used. Disclose any approximations. Keep editable sources and cue data in the project. Keep user uploads, project caches, and renders out of public repositories unless explicitly requested.

For visual checks, the optional helper below uses FFmpeg and Pillow. Substitute your actual zero-based frame numbers and inspect both PNG files.

- With `--board`, choose a representative moment from every setup. Look for repetition in the silhouettes, environments, and framing.
- For cuts, give the first frame of each incoming shot. Each row shows the outgoing frame, a 50% overlay, and the incoming frame. Look for double edges that indicate a misplaced anchor.

```sh
python3 scripts/seams.py "${PROJECT:?}/Dance.mp4" 0 90 180 300 400 530 720 806 --board -o "$PROJECT/board.png"
python3 scripts/seams.py "${PROJECT:?}/Dance.mp4" 240 490 738 -o "$PROJECT/seams.png"
```
