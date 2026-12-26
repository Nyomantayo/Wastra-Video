/** Teks panduan untuk AI agent: instruksi server, panduan lengkap (resource), dan prompt skenario. */
import { SHAPES } from '../../shared/project.ts';
import { builtinTemplates, TEMPLATE_CATEGORIES } from '../../shared/templates.ts';

export const INSTRUCTIONS = `Wastra Video edits normal and 360-degree video on this computer. The user watches the same project live in a browser at http://127.0.0.1:3600, so every edit you make appears there at once. You cannot watch video, but you can look at still frames: use them.

Workflow
1. LOOK: get_overview, then look_at_media for each clip you will use (import_media first if needed). For 360 clips you get panoramas with a degree grid; note what is where (yaw, pitch) and when (source seconds).
2. PLAN: write the scenario as ordered scenes: which media, in/out, where the camera looks, what is said, what text appears.
3. BUILD: create_project, then one build_scenario call with all scenes. It makes the voice over too and fits scene lengths to it.
4. CHECK: check_frames, look at the images, fix aim with look_through_camera + set_camera. Read the CHECK THESE warnings.
5. POLISH, when it helps: follow_object for a moving subject, update_scene filter/speedCurve, match_beats, cut_speech when somebody talks in the footage (pauses, "eee"), set_captions {"action":"auto"} last (it replaces all captions), censor for faces of strangers.
6. OUTPUT: export_project when the user wants a file, then check_jobs. For YouTube also make_thumbnail and youtube_package. You cannot upload; the user does that.

Rules that prevent most mistakes
- Units: seconds and degrees. Scene in/out and camera keyframe t are SOURCE time of the media. Text, image and audio start are TIMELINE time.
- yaw 0 = panorama centre, + = right, -180/+180 = behind. pitch + = up. fov is across the longest side: 50 close-up, 70-90 natural, 100 default. Use lens > 0 only for ultra-wide or tiny planet looks.
- Aim: read the subject's yaw/pitch from the grid, confirm with look_through_camera (red cross = centre of frame), then set the camera. Do not guess directions.
- The default stabilization "lock" cancels camera rotation, so one yaw keeps pointing the same way. But if the camera is carried around, or the subject walks, the subject still drifts to another yaw during the scene. Follow it with follow_object (find_people gives exact numbers for people), or look at the scene's first, middle and last second and use a pan.
- Two kinds of finished video: output "flat" (default; you direct the camera) and output "360" (update_project; viewers look around, camera moves do not count, except yaw in scenes with turnFront). Ask which one if the user says "YouTube 360" or is unclear.
- Scene ids stay valid after edits, but their times change; call get_project before using timeline times again.
- Nothing here deletes the user's files, and edits are undoable with undo_redo. The user may be editing by hand too, so leave scenes alone that they did not ask you to change.
- Error messages from the editor are in Indonesian and say what to fix. Talk to the user in their own language.`;

const designs = Object.keys(TEMPLATE_CATEGORIES).map((k) => `${k}: ${builtinTemplates().filter((t) => t.category === k).map((t) => t.id).join(', ')}`).join('\n');
export const GUIDE = `# Editing a video from a scenario (Wastra Video)

## Plan first
Turn the user's idea into a scene table before building. One scene = one idea, usually 3-8 seconds (short vertical video: 2-4 s).
| scene | media & source in-out | camera | narration | text | transition |
A good shape: hook (tiny planet dive or the most striking view) -> where are we -> details -> closing.

## Aiming a 360 camera
1. look_at_media with 4-8 times. In each panorama yaw runs -180..+180 left to right, pitch +90..-90 top to bottom.
2. Pick the subject's yaw/pitch. Objects near the bottom edge are close to the camera; the top is sky or ceiling.
3. look_through_camera with 2-4 candidate views. The red cross is the centre; grid numbers tell how far to shift. Example: the subject sits on the +55 line but the view is at yaw 40 -> use yaw 55.
4. Faces: fov 50-75. Rooms and landscapes: 90-110. fov over ~120 needs lens 0.35-0.7 or edges stretch.
5. Handheld footage: the camera itself moves, so the same door can be at yaw -60 at 2 s and -110 at 10 s. Always read the aim at BOTH ends of the scene. To keep a subject centred: find_people (or the grid) for its yaw/pitch/size at one clear moment, then follow_object with use "camera". By hand: camera {move:"keyframes", keyframes:[{t:4,yaw:20},{t:6,yaw:48}]}; t is the printed source time. Crossing behind (170 then -170) takes the short way automatically.
6. Slow moves look professional: pan at most ~20-30 degrees per second, push_in over the whole scene.
7. Vertical video (portrait) shows a narrow strip: fov counts vertically, so the width is only about half of it. Centre the subject well.

## Example build_scenario
{"project_id":"prj_x","scenes":[
 {"name":"Pembuka","media_id":"med_a","in":2,"out":8,"camera":{"move":"planet_in","look":{"yaw":30,"fov":95}},"narration":"Selamat datang di rumah kami!","texts":[{"text":"RUMAH KAMI","style":"title","offset":3}]},
 {"name":"Dapur","media_id":"med_a","in":8,"out":14,"camera":{"move":"pan","look":{"yaw":-40,"fov":85},"to":{"yaw":10}},"narration":"Di sebelah kiri ada dapur kecil.","transition":{"type":"dissolve","duration":0.6}}],
 "music":{"media_id":"med_song","volume":0.3}}

## Narration
- The voices read about 13-15 characters per second: 60 characters is about 4-5 s.
- Write spoken language: short sentences that end with punctuation. Numbers, Rp, %, km, dll are read correctly.
- The supertonic voices speak Indonesian and English (they follow the language of the text) and may be used in monetised videos. Their licence asks to tell viewers that the voice is AI-made; youtube_package puts that in the description.
- The Piper voice id_ID-news_tts-medium is licensed for NON-COMMERCIAL use only (CC BY-NC-SA 4.0). Never use it in an advert or a monetised video: pick a supertonic voice, or let the user record their own voice in the editor.
- fit_scene_to_narration: extend (default) lengthens a scene that is too short, match also trims a long one, off leaves it.

## Sound
Music around 0.25-0.4 under speech. Ducking (on by default) lowers music and clip sound while a voice over plays. Set a scene's volume to 0 if the original sound is noise. Look at the AUDIO strip in look_at_media to find loud or quiet parts.

get_overview lists built-in sound effects: a soft whoosh on a transition or a pop with a title is enough, do not put one everywhere.
match_beats marks the beat of the music; with snap_cuts the cuts land on it (they move by at most about half a bar). Do this before the captions.

## Captions
cut_speech {"action":"read"} shows what is said in the footage, word by word; {"action":"cut","fillers":true,"pauses":0.7} tidies it up, "remove" takes out words or sentences by number. Do this before voice overs and captions are placed when you can, though both follow the cuts.
set_captions {"action":"auto"} listens to voice overs and speech in the footage. With voice overs over background chatter use source "voice". Read the lines in get_project and fix wrong words with action "edit". Styles: klasik, kotak (readable on busy footage), tebal and sorot (short vertical video), minimal; membesar, warna, karaoke, muncul, garis (these follow the spoken word) and neon. For portrait video y about 0.72 keeps clear of the app buttons.
set_captions {"action":"translate"} adds an English or Indonesian version of every line with the same timing (locally, small model: read it and fix slang, names and jokes with "edit"). show "both" draws two languages; youtube_package then writes one subtitle file per language, which is usually better than burning both in.

## Colour and speed
filter "auto" measures the footage and is a safe start for dark or flat clips; one filter for the whole video looks calmer than many. color (hues, wheels, curves, lut) goes further: {"hues":{"blue":{"saturation":0.35}}} for a better sky. Work in this order: 1 correct one scene, 2 match_colors makes the other scenes look filmed in the same light, 3 update_project look puts one mood over the whole video (strength 0.4-0.7) without touching the scene corrections. color_area changes one part only: a bluer sky (line at the horizon), a brighter face (ellipse with follow), one colour (all + only_color). Footage that looks grey and washed out is log: set update_scene footage for S-Log3, Canon Log 3, V-Log, Apple Log or D-Log; Insta360 I-Log has no published formula, so ask the user for its LUT instead of forcing it with contrast. fx and the fast transitions (whipleft, spin, zoomblur, glitch) suit energetic videos; use one kind, not all.
Photos and normal video: give photos zoom {"move":"in","x":10,"y":5} so they do not stand still, crop in with zoom {"zoom":1.5}, level with tilt. For a vertical version of a normal video, follow_object use "camera" keeps the subject in the frame. Shaky handheld footage: update_scene steady {"mode":"smooth"}; "still" for a shot that should look like a tripod. Bent lines of an action camera: optics {"barrel":0.4}. Slow motion: speedCurve down to 0.4-0.5 on the action, up to 2-8 for walking parts with motionBlur 0.5, or speedPreset "hero"; when normal video is slower than its frame rate allows, retime_scene play "smooth" adds in-between pictures. retime_scene play "reverse" plays a scene backwards.

## Titles that look finished
add_text {"design":"nama-garis","text":"Ayu Lestari","more_texts":["Potter"]} places an animated design of several parts as one group; give color for the main colour. One style for the whole video looks calmer than many. Look at it with check_frames about 1.5 s after its start. Designs (pembuka = openers, nama = name and role, bab = chapters, kutipan = quotes, daftar = steps, angka = counters, ajakan = like/subscribe, harga = prices, banding = comparison, sorot = highlight a spot, akhir = end screen, nusantara = Indonesian patterns):
${designs}

## Labels, second picture, privacy
- add_text with pin puts a label at a place in the 360 world; follow_object use "item" makes it move along with a person or vehicle.
- add_small_video shows another direction of the same recording in a corner: same media_id, in = the scene's source time. With green_screen it lays an animation or person filmed on a plain colour over the video.
- motion on a text, image or small video makes it move (pulse for a subscribe button, credits for a closing list); keys gives exact points.
- remove_background cuts a person out without a green screen (normal video only). Behind a scene you choose colour, gradient, image or blur; on a small video the main video shows through.
- censor action "faces" covers faces it finds; follow_object use "censor" covers one chosen thing. Neither is a guarantee: look at the frames and ask the user to watch the scene before publishing.

## Finishing
check_frames after every bigger change. To try a section first: export_project {"part":{"from":12,"to":20}}. Then export_project (quality high). Other results: {"format":"mp3"} for the sound, {"format":"gif"} for a short loop, {"max_mb":16,"size":720} for WhatsApp, {"split":"chapters"} for one file per chapter. Before a big rework of a finished edit: undo_redo {"action":"save_version","name":"..."}. For a video where viewers look around by themselves: update_project {"output":"360"} first; then only the opening yaw of each scene counts and planet moves, zooms and pans do nothing. For one long walk set turnFront on the scene: the front then follows the yaw keyframes, so the path stays ahead. width 5760 looks sharper on YouTube 360.
For YouTube: set_markers for chapters (at least 3, first at 0:00, each 10 s or longer), make_thumbnail, youtube_package. Pass on every "!!" line of its checklist.

## Raw operations (apply_operations)
Clip fields: name, note, in, out, speed, speedCurve [{t,speed}], motionBlur, denoise, volume, volumeKeys [{t,v}], audioEnhance, audioFx {lowCut,highCut (Hz, 0 = off), bass,mid,treble (dB), gate,compress,deess,drive,echo,room,roomSize (0-1), pan (-1..1), pitch (semitones)}, audioMix [volume per audio track of the recording], audioCut (s), audioFrom {mediaId,offset,rate,keep}|null, censors [{id,name,shape,size,from,to,keys:[{t,yaw,pitch}]}], stabilization, stepDamping, turnFront, steady {mode:off|smooth|still,amount,crop|null} and optics {barrel,tiltX,tiltY} (normal footage, also in small videos), camera [{t,yaw,pitch,roll,fov,lens,ease}] (normal video and photos: yaw/pitch = percent from the picture centre, fov = percent of the picture shown), grade, color {lut:{name,amount}|null, curves:{all,r,g,b}, wheels:{shadows,mids,highlights}, hues:{merah,jingga,kuning,hijau,toska,biru,ungu,merahmuda}, white:[r,g,b]|null}, masks [{id,shape,width,height,turn,soft,invert,from,to,keys,pick,grade,hue,amount}] (colour areas), group (id of a colour group), fx {blur,glow,split,grain,glitch,shake}, transition, fit, scale, x, y, radius. All t in a clip are SOURCE time. Overlays also have keys [{t,x,y,scale,rotation,opacity,ease}] (t = seconds after the overlay starts); small videos have chroma {color,similarity,blend,spill} and softness 0-1 (edges fade inward). Audio items and small videos have volumeKeys, audioFx and audioMix too; audio items also crossfade, speed and speedCurve.
project.update {name?, canvas?, ducking?, output?, loudness?, range? {from,to}|null, master? {name,amount,grade,color,small} (colour of the whole video)} | group.add {group: {name, amount?, grade?, color?}, clipIds?} | group.update {id, patch} | group.remove {id} | route.update {id, patch {name, offset (seconds added to the camera clock), places [{name, km}]}} | route.remove {id} | clip.add {clip, index?} | clip.update {id, patch} | clip.source {id, mediaId} (move to its reversed or smooth-slow-motion copy, or back) | clip.remove {id, keepAttached?} | clip.move {id, index (0-based), also? [ids moving with it]} | clip.split {id, at (timeline)} | clip.duplicate {id} | clip.detachAudio {id, newId?} | clip.attachAudio {id} | camera.set {id, key} | camera.remove {id, t} | overlay.add {overlay} | overlay.update {id, patch} | overlay.remove {id} | overlay.order {id, to: front|back|up|down} | overlays.group {ids, group (any id, null = ungroup), name} | overlays.move {group, dx, dy (fraction of the screen), scale} | overlays.time {group, start, duration} | overlays.color {group, from, to} | overlays.remove {group} | items.move {ids, by (seconds)} | track.update {track: overlay|caption|video|clip|voice|sfx|music (clip = sound detached from its scene), patch: {muted?, solo?, hidden?, locked?}} | audio.add {item} | audio.update {id, patch} | audio.remove {id} | captions.update {patch: visible, style, size, y, color, accent} | captions.set {items: [{start,end,text}]} | caption.add {item} | caption.update {id, patch} | caption.remove {id} | marker.add {marker: {t,name,kind}} | marker.update {id, patch} | marker.remove {id} | markers.set {kind, items: [{t,name}]}
Shapes: overlay.add {overlay: {type:"shape", shape:"${SHAPES.join('|')}", start, duration, x, y, width, height (fraction of the shorter side), rotation, fill, stroke, strokeWidth, bend (curved line or arrow), animIn:"draw", animInTime}}. Text extras: gradient {to,angle}, glow {color,size}, spacing, lineHeight, uppercase, underline, *word* with accent {color}, letters {in,out,loop,by:letter|word|line,inTime}, count {from,to,time} with {n} in the text. Text and the shapes route (map) and profile (elevation) can follow a GPS track: route {id, by: clock|even}, with {kecepatan} {tinggi} {jarak} {sisa} {naik} {jam} {tempat} in the text; add_image route sets this up. Every overlay: blend (normal|multiply|screen|overlay|add|soft), loop, group. Images and small videos: mask (circle|heart|star|...), flipX, flipY.
Every clip.* operation takes ripple: true: texts, sounds, captions and markers then stay on the same picture when clips are removed, trimmed, moved, sped up or inserted (or set ripple on the whole call). Music that runs to the end keeps doing so.`;

export const scenarioPrompt = (a: { skenario: string; format?: string; durasi?: string }) => `Buatkan video dari skenario berikut memakai alat MCP wastra-video.

Skenario:
${a.skenario}

Format: ${a.format || 'YouTube mendatar 16:9, kecuali skenario meminta yang lain'}
Target durasi: ${a.durasi || 'sesuai kebutuhan cerita'}

Langkah kerja:
1. Panggil get_overview lalu look_at_media untuk setiap rekaman yang relevan. Catat apa yang terlihat, di yaw/pitch berapa, dan pada detik ke berapa.
2. Tulis dulu tabel rencana scene (media, in-out, arah kamera, narasi, teks, transisi) dan tunjukkan ke saya dengan singkat. Bila skenario meminta sesuatu yang tidak ada di rekaman, katakan terus terang dan usulkan penggantinya.
3. Buat proyek dengan create_project dan bangun semuanya dengan satu panggilan build_scenario, termasuk narasi berbahasa Indonesia.
4. Panggil check_frames, lihat gambarnya, lalu perbaiki arah kamera atau teks yang kurang pas sampai benar. Kalau orang atau kendaraannya bergerak, pakai follow_object. Kalau saya minta teks/subtitle, pakai set_captions action "auto" paling akhir.
5. Laporkan hasilnya secara singkat. Tanyakan sebelum mengekspor, kecuali saya sudah meminta filenya.`;
