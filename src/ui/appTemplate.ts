import { escapeHtml } from "../core/math";
import { presetGroups } from "../core/presets";
import { LOCATION_IDS, LOCATION_LABELS } from "../scene/locations";
import { SKILL_LEVELS } from "../simulation/skill";

export function renderAppTemplate(queryPattern: string): string {
  return `
  <main class="app-shell">
    <div id="menu-overlay" class="menu-overlay"></div>
    <section class="control-panel" aria-label="Juggling controls">
      <div class="panel-header">
        <button type="button" id="panel-menu-toggle" class="panel-menu-toggle" aria-label="Hide controls" aria-expanded="true">
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" aria-hidden="true">
            <path d="M3 12h18M3 6h18M3 18h18" />
          </svg>
        </button>
        <h1>Juggling Studio</h1>
        <button type="button" id="sidebar-theme-toggle" class="sidebar-theme-toggle" aria-label="Switch to light mode" title="Switch to light mode">💡</button>
        <details class="notation-info">
          <summary aria-label="Pattern notation help" title="Pattern notation">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><path d="M12 11.2v5.2" /><path d="M12 7.5h.01" /></svg>
          </summary>
          <div class="notation-popover">
            <p>Use digits and letters (<code>a=10, b=11, …, z=35</code>), e.g. <code>db97531</code> (7 objects), or synchronous pairs such as <code>(4,4)</code>. Add <code>x</code> to cross a synchronous throw and <code>*</code> to mirror a pair. A 2 is shown as a hold.</p>
          </div>
        </details>
      </div>

      <div class="playback-bar" role="group" aria-label="Playback">
        <div class="transport">
          <button type="button" id="play-pause" class="primary" title="Play or pause (Space)">Pause</button>
          <button type="button" id="restart">Restart</button>
          <button type="button" id="sound-toggle" class="icon-toggle" aria-label="Mute sound" aria-pressed="false" title="Sound on: click to mute">🔊</button>
          <select id="speed" aria-label="Playback speed" title="Playback speed">
            <option value="0.1">0.1×</option>
            <option value="0.25">0.25×</option>
            <option value="0.5">0.5×</option>
            <option value="1" selected>1×</option>
            <option value="1.5">1.5×</option>
            <option value="2">2×</option>
          </select>
        </div>
        <dl class="stats">
          <div><dt id="prop-count-label">Objects</dt><dd id="ball-count">—</dd></div>
          <div><dt id="time-label">Beat</dt><dd id="beat">0.00</dd></div>
          <div><dt>Period</dt><dd id="period">—</dd></div>
        </dl>
      </div>

      <div id="message" class="message" role="status"></div>

      <section class="panel-section" aria-labelledby="pattern-heading">
        <h2 class="panel-heading" id="pattern-heading">Pattern</h2>
        <form id="pattern-form">
          <label for="pattern" id="pattern-input-label">Siteswap</label>
          <div class="input-row">
            <input id="pattern" name="pattern" value="${escapeHtml(queryPattern)}" inputmode="text" autocomplete="off" spellcheck="false" />
            <button type="button" id="save-pattern-btn" class="save-pattern-btn" aria-label="Save pattern to favourites" aria-pressed="false" title="Save pattern to favourites">☆</button>
            <button type="submit" class="primary">Run</button>
          </div>
          <div id="throw-tiles" class="throw-tiles" role="group" aria-label="Customize individual throws" data-procedural-control hidden></div>
          <div id="throw-overrides-row" class="throw-overrides-row" data-procedural-control hidden>
            <code id="throw-overrides-input" class="throw-overrides-preview" aria-label="Full pattern line with throw settings"></code>
            <button type="button" id="copy-pattern-line" class="throw-copy-btn" title="Copy full pattern line for a routine">Copy</button>
          </div>
        </form>

        <div class="prop-row" role="group" aria-label="Juggling prop selection" data-procedural-control>
          <label for="prop-type" class="prop-inline-label">Prop</label>
          <select id="prop-type">
            <option value="ball">Balls</option>
            <option value="club" selected>Clubs</option>
            <option value="ring">Rings</option>
          </select>
          <select id="club-spin" aria-label="Club spins">
            <option value="auto">Auto Spins</option>
            <option value="0">Flats</option>
            <option value="1">Singles</option>
            <option value="2">Doubles</option>
            <option value="3">Triples</option>
            <option value="4">Quads</option>
            <option value="5">Quintuples</option>
          </select>
          <label for="prop-color" id="prop-color-control" hidden>
            <span id="prop-color-label" class="visually-hidden">Prop colour</span>
            <input type="color" id="prop-color" value="#cc2222" aria-label="Prop colour" />
          </label>
        </div>
        <output id="imported-prop-summary" class="prop-summary" hidden></output>
        <div class="catalogue-exit" data-imported-control hidden>
          <p id="catalogue-note" class="control-note"></p>
          <button type="submit" form="pattern-form" id="leave-catalogue" class="primary">← Back to siteswaps</button>
        </div>

        <div class="field-grid" data-procedural-control>
          <label for="throw-style">Throw style</label>
          <select id="throw-style" title="Backcrosses, overheads, Mills Mess and body throws (Alberts, and Treblas in reverse) apply to throws of 3 or higher. Holds and quick passes stay standard."><option value="standard">Standard</option><option value="backcross">Backcrosses</option><option value="overhead">Overhead throws</option><option value="millsMess">Mills Mess</option><option value="albert">Body throws</option><option value="trebla">Reverse body throws</option></select>
          <label for="movement">Movement</label>
          <select id="movement" title="Changing this restarts the pattern."><option value="standing">Standing</option><option value="adjust">Small adjustment steps</option><option value="stroll">Stroll round the floor</option></select>
        </div>

        <div data-procedural-control class="turn-library" title="Right hand first · clockwise on the right foot · continues your current pattern and camera view.">
          <label for="turn-preset">Turn</label>
          <select id="turn-preset" aria-label="Turn move"></select>
          <button type="button" id="run-turn" class="primary">Run turn</button>
          <span id="turn-info" hidden></span>
        </div>
        <div data-procedural-control class="turn-library" role="group" aria-label="Number of props">
          <span class="shift-label">Props</span>
          <button type="button" data-shift="-2">−2</button>
          <button type="button" data-shift="2">+2</button>
          <span id="shift-next"></span>
        </div>

        <details id="saved-patterns-group" class="library" open hidden>
          <summary>
            <span>Saved patterns</span>
            <span class="saved-patterns-head-right">
              <button type="button" id="saved-patterns-sort" class="saved-patterns-sort" title="Cycle sort order (Newest / A–Z / Props)">Newest</button>
              <small id="saved-patterns-count">0</small>
            </span>
          </summary>
          <div id="saved-patterns-list" class="saved-patterns-list"></div>
        </details>

        <details class="library" data-section="presets"><summary>Pattern presets</summary><div class="presets" aria-label="Pattern presets">
          ${presetGroups.map((group, index) => `
            <details class="preset-group" ${index === 0 ? "open" : ""}>
              <summary><span data-prop-group-label="${group.label}">${group.label}</span> <small>${group.patterns.length}</small></summary>
              <div>${group.patterns.map((preset) => `<button type="button" data-pattern="${preset}">${preset}</button>`).join("")}</div>
            </details>
          `).join("")}
        </div></details>

        <details class="library" id="jlab-library" data-section="catalogue">
          <summary>Juggling Lab catalogue</summary>
          <label for="jlab-search">Find a catalogue pattern</label>
          <input id="jlab-search" type="search" placeholder="The Big Picture, Flash Mob…" />
          <label for="jlab-collection">Collection</label>
          <select id="jlab-collection">
            <option value="">All collections</option>
          </select>
          <label for="jlab-pattern">Pattern</label>
          <select id="jlab-pattern" size="6" aria-label="Juggling Lab patterns"></select>
          <div class="button-row">
            <button id="jlab-prev" type="button" class="grow" aria-label="Previous pattern" disabled>Previous</button>
            <button id="jlab-next" type="button" class="grow" aria-label="Next pattern" disabled>Next</button>
          </div>
          <p id="jlab-info" class="control-note" role="status">Loading catalogue…</p>
          <p class="control-note">To watch a pattern in slow motion, lower the playback speed at the top.</p>
        </details>
      </section>

      <details class="panel-section" data-section="routine" data-procedural-control open>
        <summary class="panel-heading">Routine</summary>
        <details class="library ai-routine" data-section="ai">
          <summary>AI routine prompt</summary>
          <select id="ai-routine-provider" class="ai-routine-provider" aria-label="AI provider" hidden>
            <option value="workers-ai">Workers AI</option>
            <option value="deepseek">DeepSeek</option>
          </select>
          <textarea id="ai-routine-prompt" aria-label="AI routine prompt" rows="3" placeholder="e.g. 5 clubs, backcrosses, 360 into gym, singles" autocomplete="off"></textarea>
          <div class="ai-routine-actions">
            <button type="button" id="ai-routine-generate" class="primary" title="Generate a routine script from your prompt and play it">Generate</button>
            <button type="button" id="ai-routine-copy" title="Copy the full routine spec + your prompt to paste into ChatGPT, Claude, or Gemini">Copy prompt</button>
          </div>
          <p id="ai-routine-status" class="ai-routine-status" role="status" hidden></p>
        </details>
        <label for="routine-select" title="Your saved routines first, then the built-in ones grouped by object count. Built-in routines are read-only: Save keeps an edit under a name of your own.">Routines</label>
        <div class="routine-picker">
          <select id="routine-select" title="Your saved routines first, then the built-in ones grouped by object count. Built-in routines are read-only: Save keeps an edit under a name of your own.">
            <option value="">-- New Routine --</option>
          </select>
          <span id="routine-edited" hidden title="Edited since it was saved - press Save to keep the change">*</span>
          <input type="file" id="import-routines" accept=".json,application/json" style="display:none" />
        </div>
        <div class="button-row">
          <button type="button" id="play-routine" class="primary grow">Play Routine</button>
          <button type="button" id="pause-routine" class="grow" hidden>Pause</button>
        </div>
        <div style="display: flex; gap: 0.5rem; margin-top: 0.5rem; align-items: center; display: none;" id="routine-timeline-container">
          <div class="routine-scrub">
            <input type="range" id="routine-timeline" min="0" max="100" value="0" step="0.1" aria-label="Routine position" />
            <div id="routine-ticks" class="routine-ticks" aria-hidden="true"></div>
            <div id="routine-tick-name" class="routine-tick-name" aria-hidden="true" hidden></div>
          </div>
          <span id="routine-length" class="routine-length" title="How long the routine runs: every line runs at its own tempo"></span>
        </div>
        <div class="button-row routine-steps">
          <button type="button" id="routine-prev" aria-label="Previous routine">Previous</button>
          <button type="button" id="routine-next" aria-label="Next routine">Next</button>
          <button type="button" id="new-routine" class="routine-icon" title="New routine: empty the script box and start again" aria-label="New routine"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
          <button type="button" id="save-routine" class="routine-icon" title="Save routine" aria-label="Save routine"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3z" /><path d="M8 3v5h7V3" /><path d="M8 21v-6h8v6" /></svg></button>
          <details class="more-menu">
            <summary aria-label="More routine actions" title="More routine actions">⋯</summary>
            <div class="more-menu-items" role="menu">
              <button type="button" id="save-as-routine" role="menuitem" title="Store the script box under another name, leaving the routine it came from as it is" aria-label="Save the routine under another name">Save as…</button>
              <button type="button" id="rename-routine" role="menuitem" title="Rename the selected routine" aria-label="Rename the selected routine">Rename…</button>
              <button type="button" id="import-routines-btn" role="menuitem" title="Read routines from a JSON file">Import from file…</button>
              <button type="button" id="export-routines" role="menuitem" title="Download every saved routine as JSON">Export all to file</button>
              <button type="button" id="delete-routine" role="menuitem" class="danger" title="Delete the selected routine">Delete routine</button>
            </div>
          </details>
        </div>
        <div id="script-home">
        <div id="script-panel">
        <div id="routine-message" class="message" role="status" hidden></div>
        <div class="script-head">
          <label for="routine-editor">Routine script</label>
          <button type="button" id="random-routine" title="Make up a routine: random patterns, prop, place and cameras. It goes in the script box, so you can edit, save or share it">Random</button>
          <button type="button" id="script-pop-out" title="Edit the script in a window you can move and resize">Pop out</button>
        </div>
        <div class="routine-script">
          <div id="routine-highlighter" style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; padding: 0.5rem 0.5rem 3rem; font-family: monospace; font-size: 0.78rem; line-height: 1.4; color: transparent; pointer-events: none; overflow: hidden; white-space: pre; border: 1px solid transparent; box-sizing: border-box; border-radius: 8px;"></div>
          <textarea id="routine-editor" rows="6" placeholder="e.g.&#10;club&#10;7&#10;7 backcrosses&#10;7 360&#10;7 normal throws&#10;stop"></textarea>
          <div id="routine-autocomplete" class="routine-autocomplete" role="listbox" hidden></div>
        </div>
        <div class="button-row">
          <button type="button" id="routine-auto-camera" class="grow" title="Add automatic camera changes to the script, replacing any already there">Auto camera</button>
          <button type="button" id="routine-smooth-cameras" class="grow" title="Make every camera line move smoothly, or cut again if they all already do (orbit, pov and drone always cut)">Smooth cameras</button>
          <button type="button" id="routine-share" class="grow" title="Copy a link that opens this routine">Share</button>
        </div>
        </div>
        </div>
        <label for="trick-list-toggle" class="check-row" title="List each routine line over the video as it lands">
          <input type="checkbox" id="trick-list-toggle" />
          <span>Show the trick list</span>
        </label>
      </details>

      <details class="panel-section" data-section="export">
        <summary class="panel-heading">Export video</summary>
        <div data-procedural-control>
          <p class="control-note">Renders the routine script to an H.264 MP4 at 60 fps.</p>
          <div class="field-grid">
            <label for="export-resolution">Size</label>
            <div class="field-pair">
              <select id="export-resolution" title="Export resolution">
                <option value="1920">1080p</option>
                <option value="2560">1440p</option>
                <option value="3840" selected>4K UHD</option>
              </select>
              <select id="export-orientation" title="Export orientation">
                <option value="landscape" selected>Landscape</option>
                <option value="vertical">Vertical</option>
              </select>
            </div>
            <label for="export-camera">Camera</label>
            <select id="export-camera" title="Camera used for the export, independent of the view you are watching">
              <option value="current">Current view</option>
              <option value="auto">Auto shot</option>
              <option value="front" selected>Front</option>
              <option value="back">Back</option>
              <option value="side">Side</option>
              <option value="three-quarter">¾ view</option>
              <option value="wide">Wide</option>
              <option value="orbit">Orbit</option>
              <option value="orbit-2">Orbit 2</option>
              <option value="drone">Drone</option>
              <option value="first-person">POV</option>
            </select>
            <label for="export-use-script-cameras" id="export-use-script-cameras-row" class="check-row" style="grid-column: 1 / -1; margin-top: 0;" hidden title="Use the routine script's own camera lines during export. Choosing another camera above unchecks this so that camera is used for the whole video.">
              <input type="checkbox" id="export-use-script-cameras" checked />
              <span id="export-use-script-cameras-label">Use script cameras</span>
            </label>
            <label for="second-view">Second view</label>
            <select id="second-view" title="Show a second camera view beside the first, on the stage and in an export">
              <option value="" selected>None</option>
              <option value="front">Front</option>
              <option value="back">Back</option>
              <option value="side">Side</option>
              <option value="three-quarter">¾ view</option>
              <option value="wide">Wide</option>
              <option value="orbit">Orbit</option>
              <option value="orbit-2">Orbit 2</option>
            </select>
          </div>
          <label for="burn-in-tricks" class="check-row" title="Draw the trick list and the catch count into the exported file, sized for the frame's own shape. The stage's own overlay is not affected.">
            <input type="checkbox" id="burn-in-tricks" checked />
            <span>Draw trick list in the video (slower)</span>
          </label>
          <label for="export-labels" class="check-row" title="Show each throw's siteswap number beside its prop in the exported file, whether or not the stage's Labels button is on.">
            <input type="checkbox" id="export-labels" />
            <span>Show throw labels in the video</span>
          </label>
          <label for="export-paths" class="check-row" title="Show the props' flight paths in the exported file, whether or not the stage's Paths button is on. With the stage's Paths on Remaining, the file also shows only the part still to fly.">
            <input type="checkbox" id="export-paths" />
            <span>Show flight paths in the video</span>
          </label>
          <button type="button" id="export-video" class="wide" title="Render the routine script to an H.264 MP4 at 60 fps">Export routine video</button>
        </div>
        <div data-imported-control hidden>
          <p class="control-note">Renders this catalogue pattern to an H.264 MP4 at 60 fps, ending on a whole loop.</p>
          <div class="field-grid">
            <label for="short-resolution">Size</label>
            <div class="field-pair">
              <select id="short-resolution" title="Export resolution, long side first" disabled>
                <option value="1920" selected>1080p</option>
                <option value="2560">1440p</option>
                <option value="3840">4K UHD</option>
              </select>
              <select id="short-orientation" title="Portrait 9:16 for a YouTube Short, landscape 16:9 for a pattern that reads wide" disabled>
                <option value="vertical" selected>Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>
            <label for="short-camera">Camera</label>
            <select id="short-camera" title="Camera used for the export, independent of the view you are watching. Current view takes the angle and zoom on the stage; Orbit, Drone and POV keep their own motion" disabled>
              <option value="current" selected>Current view</option>
              <option value="front">Front</option>
              <option value="back">Back</option>
              <option value="side">Side</option>
              <option value="three-quarter">¾ view</option>
              <option value="wide">Wide</option>
              <option value="orbit">Orbit</option>
              <option value="orbit-2">Orbit 2</option>
              <option value="drone">Drone</option>
              <option value="first-person">POV</option>
            </select>
            <label for="short-duration">Length</label>
            <select id="short-duration" title="Target length; the export ends on the pattern's own colour cycle, so it runs just over this and can be repeated with no colour swap" disabled>
              <option value="15">15 s+</option>
              <option value="30" selected>30 s+</option>
              <option value="60">60 s+</option>
            </select>
          </div>
          <button id="export-short" type="button" class="wide" title="Render this pattern to an H.264 MP4 at 60 fps, ending on a whole loop of the pattern" disabled>Export pattern video</button>
        </div>
      </details>

      <details class="panel-section" data-section="display">
        <summary class="panel-heading">Display</summary>
        <label for="location">Location</label>
        <select id="location" title="The place the routine is filmed in. Every location is drawn in code, and the choice applies to exports too.">
          ${LOCATION_IDS.map(id => `<option value="${id}"${id === "lawn" ? " selected" : ""}>${LOCATION_LABELS[id]}</option>`).join("")}
        </select>
        <label for="crowd-density" hidden>Conference audience</label>
        <select id="crowd-density" hidden title="How full the conference room's audience is: about 65, 130 or 260 people. A fuller room costs more to draw. Applies to exports too.">
          <option value="low">Low (about 65)</option>
          <option value="medium">Medium (about 130)</option>
          <option value="high" selected>High (about 260)</option>
        </select>
        <label for="full-shadows" class="check-row" title="Sharper shadows on the ground. Turn off if the app runs slowly. Applies to exports too.">
          <input type="checkbox" id="full-shadows" checked />
          <span>Full-resolution shadows</span>
        </label>
        <label for="preload-on-launch" class="check-row" title="Build all other environments straight away when the page loads, instead of waiting 10 s for idle.">
          <input type="checkbox" id="preload-on-launch" />
          <span>Preload all environments on launch</span>
        </label>
      </details>

      <details class="panel-section" data-section="sound">
        <summary class="panel-heading">Sound &amp; music</summary>
        <label for="volume">Juggling sounds:&nbsp;<output id="volume-output">100%</output></label>
        <input id="volume" type="range" min="0" max="100" value="100" />
        <label for="headphones-3d" class="check-row" title="Binaural 3D sound: each catch, throw and bounce is heard from where it happens, in front, behind, above or below, as the camera sees it. Best on headphones; leave off for speakers. Exports use the same setting.">
          <input type="checkbox" id="headphones-3d" />
          <span>Headphones (3D sound)</span>
        </label>
        <label for="ambience-volume" title="The sound of the place, while the routine plays: wind and birdsong on the lawn, waves and gulls on the beach, the city on the rooftop, a quiet audience in the conference room. 0 turns it off. Exports include it.">Ambient sound:&nbsp;<output id="ambience-volume-output">60%</output></label>
        <input id="ambience-volume" type="range" min="0" max="100" value="60" />
        <div data-procedural-control>
        <label for="music-enabled" class="check-row">
          <input type="checkbox" id="music-enabled" />
          <span>Procedural music</span>
        </label>
        <label for="music-volume">Music volume:&nbsp;<output id="music-volume-output">50%</output></label>
        <input id="music-volume" type="range" min="0" max="100" value="50" />

        <label>Preset</label>
        <div class="music-choice" id="music-theme-buttons" aria-label="Music preset">
          <button type="button" data-theme="impact" aria-pressed="true" title="Realistic acoustic rock drumming with ghost notes and tom fills">Drums</button>
        </div>

        <label>Arrangement</label>
        <div id="music-phase-buttons" class="music-choice">
          <button type="button" data-phase="AUTO" aria-pressed="true" title="Builds with the routine: an intro on the opening line, the drop on the first trick, a hit on every new line and turn, and a timed ending">Follow routine</button>
          <button type="button" data-phase="INTRO">Intro</button>
          <button type="button" data-phase="BUILD">Build</button>
          <button type="button" data-phase="GROOVE">Groove</button>
          <button type="button" data-phase="LEAD">Lead</button>
          <button type="button" data-phase="CLIMAX">Climax</button>
        </div>
        <p class="control-note">Choose a section to hold one energy yourself. Music is included in video exports when enabled.</p>
        <button type="button" id="save-music" class="wide" title="Render the routine's music on its own, in the theme and arrangement chosen above, and download it as a WAV file">Save routine music (.wav)</button>
        </div>
      </details>

      <details class="panel-section tuning-controls" data-section="advanced" data-procedural-control>
        <summary class="panel-heading">Advanced</summary>
        <label id="skill-label">Juggler skill:&nbsp;<output id="competence-output">Solid</output></label>
        <input id="competence" type="hidden" value="95" />
        <fieldset id="skill-level" class="skill-choice" aria-labelledby="skill-label">
          ${SKILL_LEVELS.map(({ level, name, percent }) => `<button type="button" data-skill="${percent}" aria-pressed="${percent === 95}"><b>${level}</b>${name}</button>`).join("")}
        </fieldset>
        <p class="control-note">Solid suits most patterns. Below it a throw goes astray now and then: the juggler reaches for it and recovers, or drops.</p>

        <div class="slider-head">
          <label for="tempo">Tempo:&nbsp;<output id="tempo-output">130 BPM</output></label>
          <div class="mini-actions">
            <button type="button" id="save-tempo" title="Remember these timing and width settings for this pattern">Save</button>
            <button type="button" id="reset-settings" title="Put the width, spacing and dwell sliders back to their defaults">Reset</button>
          </div>
        </div>
        <input id="tempo" type="range" min="40" max="360" value="130" />
        <label for="pattern-width">Outside width:&nbsp;<output id="width-output">15 cm</output></label>
        <input id="pattern-width" type="range" min="15" max="60" value="15" />
        <label for="release-width">Release width:&nbsp;<output id="release-output">22 cm</output></label>
        <input id="release-width" type="range" min="0" max="50" value="22" />
        <label for="catch-width">Catch width:&nbsp;<output id="catch-output">65 cm</output></label>
        <input id="catch-width" type="range" min="20" max="80" value="65" />
        <label for="pattern-scale">Pattern width:&nbsp;<output id="scale-output">82%</output></label>
        <input id="pattern-scale" type="range" min="50" max="150" value="82" />
        <label for="crossing-spacing">Crossing spacing:&nbsp;<output id="spacing-output">1.0 cm</output></label>
        <input id="crossing-spacing" type="range" min="0" max="150" value="10" />
        <label for="dwell-adjustment">Dwell (controls height):&nbsp;<output id="dwell-output">0.0 beats</output></label>
        <input id="dwell-adjustment" type="range" min="-50" max="50" value="0" />

        <div class="subgroup">
          <span class="subgroup-title">Saved settings</span>
          <div class="button-row">
            <button type="button" id="export-tempos" title="Download your saved timing and width settings">Export</button>
            <button type="button" id="import-tempos-btn" title="Load timing and width settings from a file">Import</button>
            <input type="file" id="import-tempos" accept=".json,application/json" style="display:none" />
          </div>
        </div>
      </details>

      <div id="export-overlay" class="export-overlay" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div class="export-card">
          <h2 id="export-title">Rendering video</h2>
          <div class="export-bar">
            <span class="export-bar-label">Video</span>
            <div class="export-progress"><div id="export-progress-fill" class="export-progress-fill"></div></div>
            <span id="export-video-percent" class="export-bar-value">0%</span>
          </div>
          <div id="export-audio" class="export-bar export-bar-audio" hidden>
            <span class="export-bar-label">Audio</span>
            <div class="export-progress"><div id="export-audio-fill" class="export-progress-fill"></div></div>
            <span id="export-audio-percent" class="export-bar-value">0%</span>
          </div>
          <div id="export-sounds" class="export-bar export-bar-audio" hidden>
            <span class="export-bar-label">Sounds</span>
            <div class="export-progress"><div id="export-sounds-fill" class="export-progress-fill"></div></div>
            <span id="export-sounds-percent" class="export-bar-value">0%</span>
          </div>
          <p id="export-status">Preparing…</p>
          <div style="display: flex; justify-content: flex-end; margin-top: 0.8rem;">
            <button type="button" id="export-cancel">Cancel</button>
          </div>
        </div>
      </div>
      <div id="rename-overlay" class="rename-overlay" role="dialog" aria-modal="true" aria-labelledby="rename-title">
        <div class="rename-card">
          <h2 id="rename-title">Rename routine</h2>
          <input type="text" id="rename-input" placeholder="Routine name" autocomplete="off" aria-label="Routine name" />
          <div class="rename-actions">
            <button type="button" id="rename-cancel">Cancel</button>
            <button type="button" id="rename-confirm" class="primary">Rename</button>
          </div>
        </div>
      </div>
      <dialog id="about-dialog" class="about-dialog" aria-labelledby="about-title">
        <h2 id="about-title">About Juggling Studio</h2>
        <p>Copyright © 2026 Dave Man. Free software under the GNU Affero General Public License v3.0 or later, with no warranty.</p>
        <p>Source code: <a href="https://github.com/dmn001/jugglingstudio" target="_blank" rel="noopener">github.com/dmn001/jugglingstudio</a></p>
        <p>Built with Three.js (MIT) and Mediabunny (MPL-2.0). The pattern catalogue comes from Juggling Lab (GPL-2.0) by Jack Boyce and contributors. Drum samples are Big Rusty Drums by Karoryfer Samples (CC0).</p>
        <details id="about-licences">
          <summary>Full licence texts</summary>
          <pre id="about-licence-text" tabindex="0">Loading…</pre>
        </details>
        <form method="dialog" class="rename-actions"><button>Close</button></form>
      </dialog>
    </section>

    <section class="stage-wrap" aria-label="3D juggling visualization">
      <button type="button" id="mobile-menu-toggle" class="menu-toggle" aria-label="Show controls" aria-expanded="true">
        <svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" aria-hidden="true">
          <path d="M3 12h18M3 6h18M3 18h18" />
        </svg>
      </button>
      <div id="stage" class="stage-pane"></div>
      <div id="stage-second" class="stage-pane" hidden></div>
      <div class="stage-top-left">
        <div class="camera-toolbar collapsed" role="group" aria-label="Camera views">
          <button type="button" id="camera-bar-toggle" aria-keyshortcuts="C" aria-expanded="false" aria-label="Show camera views (C)" title="Show camera views (C)">📷</button>
          <div class="camera-toolbar-drawer">
            <div class="camera-toolbar-clip">
              <div class="camera-toolbar-items">
                <button type="button" data-camera="front" data-key="1" aria-keyshortcuts="1" aria-pressed="true">Front</button>
                <button type="button" data-camera="back" data-key="2" aria-keyshortcuts="2" aria-pressed="false">Back</button>
                <button type="button" data-camera="side" data-key="3" aria-keyshortcuts="3" aria-pressed="false" title="Side view · press again for the other side">Side</button>
                <button type="button" data-camera="three-quarter" data-key="4" aria-keyshortcuts="4" aria-pressed="false" title="¾ view · press again for the other side">¾ view</button>
                <button type="button" data-camera="orbit" data-key="5" aria-keyshortcuts="5" aria-pressed="false" title="Orbit · press again to turn the other way">Orbit</button>
                <button type="button" data-camera="orbit-2" data-key="6" aria-keyshortcuts="6" aria-pressed="false" title="Orbit 2 · press again to turn the other way">Orbit 2</button>
                <button type="button" data-camera="first-person" data-key="7" aria-keyshortcuts="7" aria-pressed="false">POV</button>
                <button type="button" data-camera="drone" data-key="8" aria-keyshortcuts="8" aria-pressed="false">Drone</button>
                <button type="button" data-camera="wide" data-key="9" aria-keyshortcuts="9" aria-pressed="false">Wide</button>
                <button type="button" id="paths-toggle" aria-pressed="false" title="Each prop's flight path: off, on, or only the part still to fly (P)">Paths: Off</button>
                <button type="button" id="labels-toggle" aria-pressed="false" title="Show each throw's siteswap number, or each prop's name in a catalogue pattern">Labels: Off</button>
                <span id="labels-legend" class="labels-legend" aria-label="Label colours, in the order each throw first appears" hidden></span>
                <button type="button" id="camera-bar-pin" aria-pressed="false" aria-label="Pin camera bar open" title="Pin camera bar open">📌</button>
              </div>
            </div>
          </div>
        </div>
        <div class="stage-location-bar collapsed" role="group" aria-label="Locations">
          <button type="button" id="location-bar-toggle" aria-expanded="false" aria-label="Show locations (L)" title="Show locations (L)">📍</button>
          <div class="stage-location-drawer">
            <div class="stage-location-clip">
              <div class="stage-location-items">
                ${LOCATION_IDS.map(id => `<button type="button" data-location="${id}" aria-pressed="${id === "lawn"}">${LOCATION_LABELS[id]}</button>`).join("")}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="routine-phase" class="routine-phase" role="status" hidden></div>
      <div id="catch-count-overlay" class="catch-count-overlay">0</div>
      <div id="location-toast" class="location-toast" role="status" aria-live="polite"></div>
      <div id="preload" class="preload">
        <button type="button" id="preload-button" class="preload-button" title="Build the other environments now, so switching to one never pauses. Starts by itself after 10 s without input.">Preload other environments <span id="preload-countdown"></span></button>
        <div id="preload-progress" class="preload-progress" role="status" hidden>
          <span>Preloading other environments</span>
          <progress id="preload-progress-bar" max="1" value="0"></progress>
        </div>
      </div>
      <div id="phone-note" class="phone-note" role="note" hidden>
        <span><strong>Designed for desktop</strong>There are lots of controls, and they are much easier to use with a big screen and a mouse. On a phone or tablet, the 3D may also run slower and look less sharp.</span>
        <button type="button" id="phone-note-close">OK</button>
      </div>
      <div id="slow-phone-note" class="phone-note" role="status" hidden>
        <span>This phone can't run this pattern smoothly at full sharpness. A simpler pattern or location may help.</span>
        <button type="button" id="slow-phone-note-close">OK</button>
      </div>
      <div id="trick-overlay" class="trick-overlay" role="status" hidden></div>
      <div id="compile-overlay" class="compile-overlay" role="status" hidden>Compiling routine…</div>
      <div class="hud-dock">
      <button type="button" id="update-banner" class="update-banner" title="A newer version is deployed. Click to reload." hidden>Update available — Reload</button>
      <div class="fps-pill">
        <div class="fps-cell" title="Frame rate. Click to lock it to 60 fps or unlock it to your display's refresh rate. The lock affects the preview only; exports are always 60 fps.">
          <span id="fps" class="fps-value">—</span>
          <span class="fps-unit">fps</span>
          <span id="fps-cap-badge" class="fps-cap-badge" hidden></span>
          <span class="fps-caret" aria-hidden="true">▾</span>
          <select id="frame-rate-cap" class="fps-cap-select" aria-label="Frame rate limit">
            <option value="0" selected>Unlocked</option>
            <option value="60">Locked at 60 fps</option>
          </select>
        </div>
        <button type="button" id="hud-toggle" class="fps-more-btn" aria-controls="performance-hud" aria-expanded="false" aria-label="Show detailed rendering stats" title="Detailed rendering stats">⋯</button>
      </div>
      <dl id="performance-hud" class="performance-hud" aria-label="Rendering performance">
        <div><dt>Frame</dt><dd id="frame-time">— ms</dd></div>
        <div><dt>Ratio</dt><dd id="pixel-ratio">—</dd></div>
        <div><dt>Draws</dt><dd id="draw-calls">—</dd></div>
        <div><dt>Triangles</dt><dd id="triangles">—</dd></div>
        <div><dt>Geometry</dt><dd id="geometries">—</dd></div>
        <div><dt>Textures</dt><dd id="textures">—</dd></div>
        <div><dt>Version</dt><dd id="build-version" title="commit ${typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "unknown"}">${typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev"}</dd></div>
      </dl>
      </div>
      <div class="help-dock">
        <button type="button" id="help-toggle" class="help-toggle" aria-controls="stage-hint" aria-expanded="false" aria-label="Keyboard and mouse controls">?</button>
        <div id="stage-hint" class="stage-hint" role="dialog" aria-label="Controls">
          <div class="stage-hint-head"><strong>Controls</strong><button type="button" class="stage-hint-close" aria-label="Close">×</button></div>
          <ul>
            <li><kbd>Space</kbd> pause / play</li>
            <li><kbd>F</kbd> step one frame while paused</li>
            <li><kbd>1</kbd>–<kbd>8</kbd> switch camera (<kbd>3</kbd> again for the other side; <kbd>5</kbd> or <kbd>6</kbd> again to reverse the orbit)</li>
            <li><kbd>L</kbd> change location</li>
            <li><kbd>Tab</kbd> show or hide the controls</li>
            <li><kbd>C</kbd> show or hide the camera bar</li>
            <li><kbd>Numpad 0</kbd> full screen</li>
            <li><kbd>R</kbd> run the routine</li>
            <li><kbd>Y</kbd> next throw style (<kbd>Shift</kbd>+<kbd>Y</kbd> goes back)</li>
            <li><kbd>N</kbd> normal, <kbd>O</kbd> overheads, <kbd>M</kbd> Mills Mess</li>
            <li><kbd>B</kbd> backcrosses, then body throws, then reverse body throws</li>
            <li><kbd>H</kbd> hide the on-screen text</li>
            <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move camera; <kbd>E</kbd>/<kbd>Q</kbd> up / down</li>
            <li>Click a prop to highlight it, and again to clear it</li>
            <li>In a group pattern, click a juggler to see through their eyes in POV, and again to clear it</li>
            <li>Drag to orbit, or to pan in POV</li>
            <li>Right-drag or <kbd>Shift</kbd>+drag to move the shot; <kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd><kbd>↓</kbd> too</li>
            <li>Scroll to zoom (in POV, scroll to widen the view)</li>
          </ul>
          <button type="button" id="about-open" class="about-open">About &amp; licences</button>
        </div>
      </div>
    </section>
    <div id="script-window" class="script-window" role="dialog" aria-label="Routine script" hidden>
      <div class="script-window-head" id="script-window-head">
        <strong>Routine script</strong>
        <button type="button" id="script-window-close" aria-label="Close">×</button>
      </div>
      <div class="script-window-body" id="script-window-body"></div>
      <div class="script-window-foot">
        <button type="button" id="script-window-play" class="primary">Play Routine</button>
      </div>
    </div>
  </main>
`;
}
