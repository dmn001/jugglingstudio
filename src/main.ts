import { insertTurn } from "./core/insertTurn";
import { setSky } from "./scene/skyBirds";
import { SKILL_LEVELS, skillLevelFor } from "./simulation/skill";
import {
  scheduledTurns,
  turnPresetForId,
  turnPresetsForBallCount,
} from "./core/buildFiveUp360";
import { presetGroups } from "./core/presets";
import { shiftSiteswap } from "./core/shiftSiteswap";
import { splitSiteswapSequence } from "./core/splitSiteswapSequence";
import "./style.css";
import { JugglingAudio } from "./audio/JugglingAudio";
import {
  isMusicTheme,
  JugglingMusic,
  MUSIC_THEME_LABELS,
} from "./audio/JugglingMusic";
import { buildSchedule } from "./core/buildSchedule";
import { buildChainedSchedule } from "./core/buildChainedSchedule";
import { routineCompetence, routineErrorLineIndices, type RoutineCameraId, type RoutineCameraSwitch, type RoutineScriptResult } from "./core/buildRoutineScript";
import { applyRoutineAutocomplete, routineAutocompleteSuggestions, routineClickSuggestions, type AutocompleteResult } from "./core/routineAutocomplete";
import { readSharedRoutine, routineLinkName, sharedRoutineHash, type SharedRoutine } from "./core/sharedRoutine";
import { isRoutineLineWrong, isTrickLine, propCountAbove, routineWords } from "./core/routineWords";
import { patternCatchWidthCm, routineCatchWidthCm } from "./core/patternCatchWidth";
import { CHECKED_COMPETENCES, patternFit } from "./core/patternFit";
import { TRICK_LIST_STEPS, trickEntriesAt, type TrickEntry } from "./core/routineTrickList";
import {
  copyNameFor,
  mergeRoutines,
  parseRoutineFile,
  serializeRoutines,
  type SavedRoutine,
} from "./core/routineFile";
import { ROUTINES_STORAGE_KEY, RoutineStore, type RoutineChanges } from "./core/routineStore";
import { requestCheckedRoutine, routineProblem } from "./core/aiRoutine";
import shippedRoutinesText from "./routines.json?raw";
import { buildTransitionRoutine } from "./core/buildTransitionRoutine";
import { actCompileSettings, routineBuildKey, RoutineCompiler, type RoutineActSettings } from "./core/routineCompiler";
import { readyRoutineId, textHash, unpackRoutine } from "./core/readyRoutine";
import readyRoutines from "virtual:ready-routines";
import { buildCopyableAiPrompt } from "./core/routinePrompt";
import { splitRoutineActs, type RoutineActSpec } from "./core/splitRoutineActs";
import { parseSiteswap } from "./core/parseSiteswap";
import type { ParsedSiteswap, Schedule, ThrowStyle } from "./core/types";
import { validateSiteswap } from "./core/validateSiteswap";
import { JugglingRenderer } from "./scene/JugglingRenderer";
import { AdaptiveResolution } from "./scene/renderSizing";
import { isCrowdDensity, isLocation, LOCATION_IDS, LOCATION_LABELS, type CrowdDensity, type LocationId } from "./scene/locations";
import { setOutsideColumnWidth, setPatternScale, setCrossingSpacing, setDwellAdjustment, setReleaseWidth, setCatchWidth, setMillsDepth, liveFit, runningThrowStyle, USUAL_FIT } from "./simulation/trajectory";
import { Vector3 } from "three";
import type { CameraView } from "./scene/JugglingRenderer";
import { defaultTempoForSiteswap, saveCustomSettings, getCustomSettings, exportCustomTempos, importCustomTempos, canonicalRotation } from "./simulation/defaultTempo";
import { SimulationClock } from "./simulation/SimulationClock";
import type { MovementPath } from "./simulation/bodyMotion";
import { randomRoutineScript } from "./core/randomRoutine";
import { setGlobalSpinOverride, type SpinOverride } from "./simulation/clubSwing";
import type { VideoFileWriter } from "./export/videoFile";
import {
  frameBeatStep,
  regionsDurationSeconds,
  secondsAtBeat,
  withSignOffTail,
  type FrameRegion,
} from "./export/frameTimeline";
import type { HandPlaceSample, TimedPlacedSound } from "./export/audioTrack";
import { AmbiencePlayer, ambienceTimeline, applauseBeat, applauseCues, turnApplause, waveCrashCues } from "./audio/ambience";
import { encoderSupport, videoExportBlockedReason } from "./export/exportSupport";
import { buildShotListV2, seedFromScript, type ShotAngle } from "./export/shotListV2";
import { autoCameraScript, countCameras, toggleSmoothCameras } from "./export/autoCameras";
import { dampingAlpha } from "./scene/cameraMotion";
import { blendViewFrames, buildScriptCameraCuts, smoothCatchesEachSide, type ScriptCameraCut, type ViewFrame } from "./export/scriptCameras";
import { shortFrame, shortLength } from "./export/shortLength";
import {
  contextMeasure,
  drawCatchCount,
  drawTrickList,
  layoutTrickList,
  signOffOpacity,
  SIGN_OFF_SECONDS,
  type OverlayGeometry,
  type OverlayLayout,
  type OverlayTerm,
} from "./export/burnedInOverlay";

import { OWN_PATTERN_HEADINGS, ownPatternGroup } from "./core/ownPatternGroups";
import { OWN_COLLECTION, patternFromLink, patternLinkName } from "./core/patternLink";
import { loadImportedClip, type ImportedCatalogue, type ImportedEntry, type ImportedClip } from "./simulation/importedMotion";
import { JUGGLING_JUGGLERS_ID, OLD_JUGGLING_JUGGLERS_ID, addNestedPatterns } from "./simulation/nestedJugglers";

/** The link the page was opened with, read before anything below rewrites the address. */
const pageQuery = new URLSearchParams(window.location.search);
const linkedLibraryId = pageQuery.get("jlab");
const queryLibraryId = linkedLibraryId === OLD_JUGGLING_JUGGLERS_ID ? JUGGLING_JUGGLERS_ID : linkedLibraryId;
const queryPattern = pageQuery.get("pattern") ?? "5";
const queryRoutine = pageQuery.get("routine");
/** Show live turn/transition phase debug banners at the bottom left only with ?debug=1. */
const debugPhaseOverlay = new URLSearchParams(window.location.search).get("debug") === "1";

// Building the app holds the page for a second or more, so the loading screen (see index.html) is
// given a frame to show first. A tab in the background draws no frames, so it does not wait for one.
await new Promise<void>(resolve => {
  requestAnimationFrame(() => setTimeout(resolve));
  setTimeout(resolve, 500);
});

document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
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
        <div id="interactive-transport" class="transport" style="display:none" aria-label="Interactive juggling controls">
          <button type="button" id="start-juggling" class="primary">Start Juggling</button>
          <button type="button" id="stop-juggling">Stop Juggling</button>
          <button type="button" id="reset-juggling">Reset</button>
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
            <button type="submit" class="primary">Run</button>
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

        <div id="routine-options" hidden>
          <label for="routine-cycles">Target pattern cycles</label>
          <select id="routine-cycles"><option value="2">2 cycles</option><option value="4" selected>4 cycles</option><option value="8">8 cycles</option><option value="16">16 cycles</option></select>
          <p class="control-note">Starts in the default pattern for this object count and rhythm, connects to your siteswap, then returns without collecting.</p>
        </div>
        <label id="collect-throws-label" style="display:none">Required catches:&nbsp;<output id="collect-throws-output">—</output> <span id="collect-prop-multiplier">(2× objects)</span></label>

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
          <label for="jlab-search">Find a pattern</label>
          <input id="jlab-search" type="search" placeholder="423, half shower, passing…" />
          <label for="jlab-collection">Collection</label>
          <select id="jlab-collection">
            <option value="">All collections</option>
          </select>
          <label for="jlab-pattern">Pattern</label>
          <select id="jlab-pattern" size="6" aria-label="Juggling Lab patterns"></select>
          <div class="button-row">
            <button id="jlab-prev" type="button" aria-label="Previous pattern" disabled>Previous</button>
            <button id="jlab-next" type="button" aria-label="Next pattern" disabled>Next</button>
            <button id="jlab-run" type="button" class="primary grow" disabled>Run selected</button>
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

const stage = document.querySelector<HTMLDivElement>("#stage")!;
const appShell = document.querySelector<HTMLElement>(".app-shell")!;
const mobileMenuToggle = document.querySelector<HTMLButtonElement>("#mobile-menu-toggle")!;
const panelMenuToggle = document.querySelector<HTMLButtonElement>("#panel-menu-toggle")!;
const menuOverlay = document.querySelector<HTMLDivElement>("#menu-overlay")!;

// The version above is baked in when the page is served, so in development it is refreshed
// from the dev server instead: a commit then shows on the next reload rather than only after
// the dev server is restarted (see appVersionEndpoint in vite.config.ts). A build has no dev
// server to ask, and keeps what it was built with.
if (import.meta.env.DEV) {
  void fetch(`${import.meta.env.BASE_URL}__app-version`)
    .then(response => (response.ok ? response.json() as Promise<{ version: string; commit: string }> : undefined))
    .then(info => {
      const row = document.querySelector<HTMLElement>("#build-version");
      if (!row || info === undefined) return;
      row.textContent = info.version;
      row.title = `commit ${info.commit}`;
    })
    .catch(() => { /* The baked version stands. */ });
} else if (typeof __APP_VERSION__ === "string") {
  const updateBanner = document.querySelector<HTMLButtonElement>("#update-banner");
  if (updateBanner) {
    const runningVersion = __APP_VERSION__;
    const runningCommit = typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "";
    let lastCheckedAt = 0;
    let pollTimer: number | undefined;
    updateBanner.addEventListener("click", () => { window.location.reload(); });
    const checkForUpdate = () => {
      const now = Date.now();
      if (now - lastCheckedAt < 5_000) return;
      lastCheckedAt = now;
      void fetch(`${import.meta.env.BASE_URL}version.json?t=${now}`, { cache: "no-store", credentials: "same-origin" })
        .then(response => (response.ok ? response.json() as Promise<{ version?: string; commit?: string }> : undefined))
        .then(info => {
          if (!info?.version) return;
          if (info.version !== runningVersion || (runningCommit && info.commit && info.commit !== runningCommit)) {
            updateBanner.textContent = `Update available (${info.version}) — Reload`;
            updateBanner.hidden = false;
            if (pollTimer !== undefined) {
              window.clearInterval(pollTimer);
              pollTimer = undefined;
            }
          }
        })
        .catch(() => { /* Offline or transient error: retry on next interval. */ });
    };
    pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") checkForUpdate();
    }, 30_000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && updateBanner.hidden) checkForUpdate();
    });
    window.addEventListener("focus", () => {
      if (updateBanner.hidden) checkForUpdate();
    });
  }
}

let isMenuOpen = window.innerWidth > 760;

function updateMenuDOM() {
  mobileMenuToggle.setAttribute("aria-expanded", String(isMenuOpen));
  panelMenuToggle.setAttribute("aria-expanded", String(isMenuOpen));

  if (isMenuOpen) {
    appShell.classList.remove("menu-closed");
    appShell.classList.add("menu-open");
  } else {
    appShell.classList.remove("menu-open");
    appShell.classList.add("menu-closed");
  }
}

function toggleMenu() {
  isMenuOpen = !isMenuOpen;
  updateMenuDOM();
  wakeMenuToggle();
}

/** Whether the sidebar is laid over the stage, as it is on a phone, rather than beside it. */
const sidebarCoversStage = window.matchMedia("(max-width: 760px)");

/**
 * On a phone the open sidebar covers the stage, so once something has started playing it is
 * put away for the juggling to be watched. Called only when the start worked: after an error
 * the sidebar stays up, with the message in it.
 */
function hideSidebarToWatch(): void {
  if (!isMenuOpen || !sidebarCoversStage.matches) return;
  isMenuOpen = false;
  updateMenuDOM();
}

// Full screen with the sidebar hidden, the top-left buttons (hamburger, camera, and
// location) fade out after 3 seconds without a tap, mouse move, or keypress so nothing
// sits over the stage, and come straight back on activity. A pinned camera bar or open
// drawer stays visible until closed. Browser full screen (F11) does not use the
// Fullscreen API, so a window that covers the whole screen counts too.
const MENU_TOGGLE_IDLE_MS = 3000;
let menuToggleIdleTimer: number | undefined;

function isFullScreen(): boolean {
  return document.fullscreenElement !== null ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (window.innerWidth >= screen.width && window.innerHeight >= screen.height);
}

/** Whether the device is a phone/touchscreen (portrait or landscape). */
const isTouchDevice = window.matchMedia("(pointer: coarse)");

function wakeMenuToggle(): void {
  const cameraBar = document.querySelector<HTMLElement>(".camera-toolbar");
  const locationBar = document.querySelector<HTMLElement>(".stage-location-bar");
  const catchCount = document.querySelector<HTMLElement>("#catch-count-overlay");
  const fpsPill = document.querySelector<HTMLElement>(".fps-pill");
  mobileMenuToggle.classList.remove("idle");
  cameraBar?.classList.remove("idle");
  locationBar?.classList.remove("idle");
  catchCount?.classList.remove("idle");
  fpsPill?.classList.remove("idle");
  window.clearTimeout(menuToggleIdleTimer);
  menuToggleIdleTimer = window.setTimeout(() => {
    if (!isMenuOpen && isFullScreen()) {
      mobileMenuToggle.classList.add("idle");
      if (cameraBar && cameraBar.classList.contains("collapsed") && !cameraBar.classList.contains("pinned")) {
        cameraBar.classList.add("idle");
      }
      if (locationBar && locationBar.classList.contains("collapsed")) {
        locationBar.classList.add("idle");
      }
      if (sidebarCoversStage.matches || isTouchDevice.matches) {
        catchCount?.classList.add("idle");
        fpsPill?.classList.add("idle");
      }
    }
  }, MENU_TOGGLE_IDLE_MS);
}

for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const) {
  window.addEventListener(type, wakeMenuToggle, { passive: true });
}
document.addEventListener("fullscreenchange", wakeMenuToggle);
window.addEventListener("resize", wakeMenuToggle);
wakeMenuToggle();

mobileMenuToggle.addEventListener("click", toggleMenu);
panelMenuToggle.addEventListener("click", toggleMenu);
menuOverlay.addEventListener("click", toggleMenu);

// On a phone the sidebar can be swiped away to the left, on itself or on the dimmed stage
// beside it. It follows the finger, and closes once dragged past a third of its width or
// flicked; short of that it springs back. A touch that starts on a slider, box or picker
// is left to that control, and a mostly vertical drag is the panel's own scroll.
const controlPanel = document.querySelector<HTMLElement>(".control-panel")!;
const SWIPE_SLOP_PX = 10;
const FLICK_MS = 250;
const FLICK_PX = 40;
let swipe: { x: number; y: number; at: number; dx: number; dragging: boolean } | undefined;

function startSwipe(event: TouchEvent): void {
  swipe = undefined;
  if (!isMenuOpen || !sidebarCoversStage.matches || event.touches.length !== 1) return;
  if ((event.target as Element).closest("input, textarea, select, [contenteditable]")) return;
  const touch = event.touches[0];
  swipe = { x: touch.clientX, y: touch.clientY, at: performance.now(), dx: 0, dragging: false };
}

function moveSwipe(event: TouchEvent): void {
  if (!swipe) return;
  const touch = event.touches[0];
  const dx = touch.clientX - swipe.x;
  const dy = touch.clientY - swipe.y;
  if (!swipe.dragging) {
    if (Math.abs(dx) < SWIPE_SLOP_PX && Math.abs(dy) < SWIPE_SLOP_PX) return;
    if (dx > -SWIPE_SLOP_PX || Math.abs(dy) > Math.abs(dx)) {
      swipe = undefined;
      return;
    }
    swipe.dragging = true;
    controlPanel.style.transition = "none";
  }
  swipe.dx = Math.min(0, dx);
  controlPanel.style.transform = `translateX(${swipe.dx}px)`;
}

function endSwipe(): void {
  const ended = swipe;
  swipe = undefined;
  if (!ended?.dragging) return;
  // Back to the stylesheet's slide, which carries on from where the finger let go.
  controlPanel.style.transition = "";
  controlPanel.style.transform = "";
  const flicked = performance.now() - ended.at < FLICK_MS && -ended.dx > FLICK_PX;
  if (flicked || -ended.dx > controlPanel.offsetWidth / 3) {
    isMenuOpen = false;
    updateMenuDOM();
  }
}

for (const surface of [controlPanel, menuOverlay]) {
  surface.addEventListener("touchstart", startSwipe, { passive: true });
  surface.addEventListener("touchmove", moveSwipe, { passive: true });
  surface.addEventListener("touchend", endSwipe);
  surface.addEventListener("touchcancel", endSwipe);
}

// Initialize
updateMenuDOM();

const sidebarThemeToggle = document.querySelector<HTMLButtonElement>("#sidebar-theme-toggle")!;
const sidebarThemeKey = "juggling.sidebarTheme";
let sidebarLight = false;
try {
  sidebarLight = localStorage.getItem(sidebarThemeKey) === "light";
} catch {
  // Default to dark when storage is blocked.
}
function applySidebarTheme(): void {
  appShell.classList.toggle("sidebar-light", sidebarLight);
  sidebarThemeToggle.textContent = sidebarLight ? "🌙" : "💡";
  const label = sidebarLight ? "Switch to dark mode" : "Switch to light mode";
  sidebarThemeToggle.setAttribute("aria-label", label);
  sidebarThemeToggle.title = label;
}
applySidebarTheme();
sidebarThemeToggle.addEventListener("click", () => {
  sidebarLight = !sidebarLight;
  applySidebarTheme();
  try {
    localStorage.setItem(sidebarThemeKey, sidebarLight ? "light" : "dark");
  } catch {
    // Toggling still works when storage is blocked.
  }
});

/** Set when a routine link opens the Routine section, so that is not remembered as the viewer's choice. */
let routineOpenedByLink = false;

// Each sidebar section remembers whether it was left open or closed.
for (const section of document.querySelectorAll<HTMLDetailsElement>("details[data-section]")) {
  const key = `juggling.section.${section.dataset.section}`;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) section.open = saved === "open";
  } catch {
    // The markup's own default stands when storage is unavailable.
  }
  section.addEventListener("toggle", () => {
    if (section.dataset.section === "routine" && routineOpenedByLink) {
      routineOpenedByLink = false;
      return;
    }
    try {
      localStorage.setItem(key, section.open ? "open" : "closed");
    } catch {
      // Toggling still works when storage is blocked.
    }
  });
}

// The routine's "more" menu closes once an action is picked, on a click anywhere
// else, and on Escape.
for (const menu of document.querySelectorAll<HTMLDetailsElement>(".more-menu")) {
  menu.addEventListener("click", event => {
    if ((event.target as HTMLElement).closest(".more-menu-items button")) menu.open = false;
  });
  document.addEventListener("click", event => {
    if (menu.open && !menu.contains(event.target as Node)) menu.open = false;
  });
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  });
}
/** The location the page was last left in, so it is the only one built before the first frame. */
function savedLocation(): LocationId {
  try {
    const saved = localStorage.getItem("juggling.location");
    return isLocation(saved) ? saved : "lawn";
  } catch {
    return "lawn";
  }
}
/** The conference room's audience as last left, so that room is built once, at that size. */
function savedCrowdDensity(): CrowdDensity {
  try {
    const saved = localStorage.getItem("juggling.crowdDensity");
    return isCrowdDensity(saved) ? saved : "high";
  } catch {
    return "high";
  }
}
/**
 * A phone or tablet, by its main input being a finger. Their GPUs cannot draw this scene at
 * 60 fps as a desktop does, so the live stage leaves out the ambient occlusion (exports keep
 * it), draws at an adaptive resolution, and defaults to the 60 fps lock.
 */
const touchFirstDevice = matchMedia("(pointer: coarse)").matches;
const renderer = new JugglingRenderer(stage, savedLocation(), savedCrowdDensity(), !touchFirstDevice);
const clock = new SimulationClock();
// Development builds hand the renderer and clock to the pose check (scripts/poses.mjs),
// which steps frames itself so every capture is repeatable. Production builds leave it out.
if (import.meta.env.DEV) Object.assign(window, { __jugglingStudio: { renderer, clock } });
const adaptiveResolution = touchFirstDevice ? new AdaptiveResolution() : undefined;
if (adaptiveResolution) renderer.setPixelRatioCap(adaptiveResolution.ratio);
if (touchFirstDevice) renderer.setLiveMobileShadows(true);
if (touchFirstDevice) showPhoneNote();

/** Tells a phone or tablet visitor the app is made for a PC, until they have closed the note once. */
function showPhoneNote(): void {
  const key = "juggling.phoneNoteClosed";
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    // Storage is unavailable: show the note each visit.
  }
  const note = document.querySelector<HTMLElement>("#phone-note")!;
  note.hidden = false;
  document.querySelector("#phone-note-close")!.addEventListener("click", () => {
    note.hidden = true;
    try {
      localStorage.setItem(key, "1");
    } catch {
      // Storage is unavailable.
    }
  });
}
const jugglingAudio = new JugglingAudio();
const jugglingMusic = new JugglingMusic();
const ambience = new AmbiencePlayer();
clock.tempo = 130;
const form = document.querySelector<HTMLFormElement>("#pattern-form")!;
const patternInput = document.querySelector<HTMLInputElement>("#pattern")!;
const message = document.querySelector<HTMLDivElement>("#message")!;
const ballCount = document.querySelector<HTMLElement>("#ball-count")!;
const beatOutput = document.querySelector<HTMLElement>("#beat")!;
const periodOutput = document.querySelector<HTMLElement>("#period")!;
const playPause = document.querySelector<HTMLButtonElement>("#play-pause")!;
const restart = document.querySelector<HTMLButtonElement>("#restart")!;
const soundToggle = document.querySelector<HTMLButtonElement>("#sound-toggle")!;
const pathsToggle = document.querySelector<HTMLButtonElement>("#paths-toggle")!;
const competence = document.querySelector<HTMLInputElement>("#competence")!;
const competenceOutput = document.querySelector<HTMLOutputElement>("#competence-output")!;
const skillButtons = [...document.querySelectorAll<HTMLButtonElement>("#skill-level button")];
for (const button of skillButtons) {
  button.addEventListener("click", () => {
    // A level chosen by hand stays, rather than being swapped back after a routine.
    competenceBeforeRoutine = undefined;
    showCompetence(Number(button.dataset.skill));
    competence.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/**
 * A routine can set its own competence with a `competence 100` line: very high throws,
 * such as z club flats, only stay clear at perfect throws. The viewer's own level is kept
 * here while one does, and comes back when another routine or a pattern loads.
 */
let competenceBeforeRoutine: number | undefined;

function showCompetence(percent: number): void {
  competence.value = String(Math.round(Math.min(Math.max(percent, 0), 100)));
  const shown = Number(competence.value);
  const level = skillLevelFor(shown);
  // A routine or an older link can hold a number between the levels.
  competenceOutput.value = shown === level.percent ? level.name : `${level.name} (${shown}%)`;
  for (const button of skillButtons) button.setAttribute("aria-pressed", String(Number(button.dataset.skill) === level.percent));
  renderer.setCompetence(Number(competence.value) / 100, clock.beat);
}

/** Applies a routine's competence, or puts the viewer's own level back for one without. */
function setRoutineCompetence(percent: number | undefined): void {
  if (percent !== undefined) {
    competenceBeforeRoutine ??= Number(competence.value);
    showCompetence(percent);
  } else if (competenceBeforeRoutine !== undefined) {
    showCompetence(competenceBeforeRoutine);
    competenceBeforeRoutine = undefined;
  }
}

let locationBeforeRoutine: LocationId | undefined;

function showLocation(location: LocationId): void {
  locationSelect.value = location;
  setStageLocation(location);
}

/**
 * Moves the stage to `location` and, if that is a change, names the new place in the top left
 * corner for two seconds before it fades out (see .location-toast).
 */
function syncStageLocation(location: LocationId): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>(".stage-location-bar button[data-location]");
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(button.dataset.location === location));
  }
  const toggle = document.querySelector<HTMLButtonElement>("#location-bar-toggle");
  if (toggle) toggle.title = `Location: ${LOCATION_LABELS[location]} (L)`;
  // Only the conference room has an audience to set.
  for (const part of document.querySelectorAll<HTMLElement>('#crowd-density, label[for="crowd-density"]')) {
    part.hidden = location !== "conference-room";
  }
}

function setStageLocation(location: LocationId): void {
  syncStageLocation(location);
  const changed = location !== renderer.getLocation();
  renderer.setLocation(location);
  if (!changed) return;
  const toast = document.querySelector<HTMLDivElement>("#location-toast")!;
  toast.textContent = LOCATION_LABELS[location];
  // Restarts the fade for a switch that comes before the last one has faded.
  toast.classList.remove("is-showing");
  void toast.offsetWidth;
  toast.classList.add("is-showing");
}

/** Applies a routine's location, or puts the picker's own location back for one without. */
function setRoutineLocation(location: LocationId | undefined): void {
  if (location !== undefined) {
    locationBeforeRoutine ??= renderer.getLocation();
    showLocation(location);
  } else if (locationBeforeRoutine !== undefined) {
    showLocation(locationBeforeRoutine);
    locationBeforeRoutine = undefined;
  }
}

const tempo = document.querySelector<HTMLInputElement>("#tempo")!;
const tempoOutput = document.querySelector<HTMLOutputElement>("#tempo-output")!;
const volume = document.querySelector<HTMLInputElement>("#volume")!;
const volumeOutput = document.querySelector<HTMLOutputElement>("#volume-output")!;
const speed = document.querySelector<HTMLSelectElement>("#speed")!;
const fpsOutput = document.querySelector<HTMLElement>("#fps")!;
const frameTimeOutput = document.querySelector<HTMLElement>("#frame-time")!;
const pixelRatioOutput = document.querySelector<HTMLElement>("#pixel-ratio")!;
const drawCallsOutput = document.querySelector<HTMLElement>("#draw-calls")!;
const trianglesOutput = document.querySelector<HTMLElement>("#triangles")!;
const geometriesOutput = document.querySelector<HTMLElement>("#geometries")!;
const texturesOutput = document.querySelector<HTMLElement>("#textures")!;
const catchCountOverlay = document.querySelector<HTMLElement>("#catch-count-overlay")!;
const cameraButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-camera]")];
/**
 * Number keys pick the camera views in the toolbar's own order: 1 = Front,
 * 2 = Back, and so on. Numpad digits do the same.
 */
const cameraKeyViews: Record<string, CameraView | undefined> = {
  Digit1: "front",
  Digit2: "back",
  Digit3: "side",
  Digit4: "three-quarter",
  Digit5: "orbit",
  Digit6: "orbit-2",
  Digit7: "first-person",
  Digit8: "drone",
  Digit9: "wide",
  Numpad1: "front",
  Numpad2: "back",
  Numpad3: "side",
  Numpad4: "three-quarter",
  Numpad5: "orbit",
  Numpad6: "orbit-2",
  Numpad7: "first-person",
  Numpad8: "drone",
  Numpad9: "wide",
};
const labelsToggle = document.querySelector<HTMLButtonElement>("#labels-toggle")!;
const interactiveTransport = document.querySelector<HTMLElement>("#interactive-transport")!;
const startJuggling = document.querySelector<HTMLButtonElement>("#start-juggling")!;
const stopJuggling = document.querySelector<HTMLButtonElement>("#stop-juggling")!;
const resetJuggling = document.querySelector<HTMLButtonElement>("#reset-juggling")!;
const propTypeSelect = document.querySelector<HTMLSelectElement>("#prop-type")!;
const currentProp = () => propTypeSelect.value as "ball" | "club" | "ring";
const propColorInput = document.querySelector<HTMLInputElement>("#prop-color")!;
const clubSpinSelect = document.querySelector<HTMLSelectElement>("#club-spin")!;
const propColorControl = document.querySelector<HTMLElement>("#prop-color-control")!;
const propColorLabel = document.querySelector<HTMLElement>("#prop-color-label")!;
const propCountLabel = document.querySelector<HTMLElement>("#prop-count-label")!;
const collectThrowsLabel = document.querySelector<HTMLElement>("#collect-throws-label")!;
const collectThrowsOutput = document.querySelector<HTMLOutputElement>("#collect-throws-output")!;
const collectPropMultiplier = document.querySelector<HTMLElement>("#collect-prop-multiplier")!;

type PropKind = "ball" | "club" | "ring";
const propNames: Record<PropKind, { singular: string; plural: string }> = {
  ball: { singular: "ball", plural: "balls" },
  club: { singular: "club", plural: "clubs" },
  ring: { singular: "ring", plural: "rings" },
};

function currentPropNames(): { singular: string; plural: string } {
  return propNames[renderer.propType];
}

function propCountPhrase(count: number): string {
  const names = currentPropNames();
  return `${count} ${count === 1 ? names.singular : names.plural}`;
}

function propCountAdjective(count: number): string {
  return `${count}-${currentPropNames().singular}`;
}

function propAwareText(text: string): string {
  if (renderer.propType === "ball") return text;
  const names = currentPropNames();
  const capitalSingular = names.singular[0].toUpperCase() + names.singular.slice(1);
  const capitalPlural = names.plural[0].toUpperCase() + names.plural.slice(1);
  return text
    .replace(/\bBalls\b/g, capitalPlural)
    .replace(/\bBall\b/g, capitalSingular)
    .replace(/\bballs\b/g, names.plural)
    .replace(/\bball\b/g, names.singular);
}

function updatePropLanguage(): void {
  const names = currentPropNames();
  propCountLabel.textContent = names.plural[0].toUpperCase() + names.plural.slice(1);
  collectPropMultiplier.textContent = `(2× ${names.plural})`;
  propColorControl.hidden = renderer.propType === "ball";
  clubSpinSelect.style.display = renderer.propType === "club" ? "inline-block" : "none";
  if (renderer.propType !== "ball") {
    const colourName = `${names.singular[0].toUpperCase()}${names.singular.slice(1)} colour`;
    propColorLabel.textContent = colourName;
    propColorInput.setAttribute("aria-label", colourName);
    propColorInput.title = colourName;
    propColorInput.value = renderer.propType === "club"
      ? renderer.clubColor
      : renderer.ringColor;
  }
  for (const label of document.querySelectorAll<HTMLElement>("[data-prop-group-label]")) {
    label.textContent = label.dataset.propGroupLabel!.replace(/\bballs\b/i, names.plural);
  }
}

/**
 * Set for the one load after the juggler has picked up dropped props, so the pattern starts
 * from the beginning with every prop in hand, as a routine does, rather than already running.
 */
let startNextPatternCold = false;

/** Set when the juggler has picked up after a drop in a video being exported, for its frame loop to see. */
let exportPickupComplete = false;

renderer.onPickupComplete = () => {
  // Another go, which goes wrong in its own way at a lower skill.
  renderer.attempt += 1;
  if (exporting) {
    // The export starts its own next take: the live stage's restart would pull the routine from under it.
    exportPickupComplete = true;
    return;
  }
  // A prop has been restored: restart the scripted routine, or reload the pattern.
  if (activeRoutineLines) playRoutine(routineEditor.value);
  else {
    startNextPatternCold = true;
    // In the view it was in, rather than back at the front.
    loadPattern(patternInput.value, { keepCamera: true });
  }
};

renderer.onPropClick = ballId => renderer.toggleHighlight(ballId);

renderer.onDrop = () => {
  message.textContent = propAwareText("Dropped a ball! Picking it up...");
  message.className = "message error";
  activeRoutine = undefined;
  routinePhase.hidden = true;
  failTrickOverlay();
};

renderer.onCollision = () => {
  message.textContent = propAwareText("Ball collision! Restarting...");
  message.className = "message error";
  activeRoutine = undefined;
  routinePhase.hidden = true;
  // A collision drops a prop, which ends the run: the trick list goes red.
  failTrickOverlay();
};

/**
 * The catch count the last render reported. The stage's own readout is one consumer of it and
 * a burned-in export is the other, so the number is kept here rather than only in the element.
 */
let liveCatchCount = 0;

renderer.onCatchCountChange = (count) => {
  liveCatchCount = count;
  catchCountOverlay.textContent = String(count);
};

const routineCycles = document.querySelector<HTMLSelectElement>("#routine-cycles")!;
const routinePhase = document.querySelector<HTMLElement>("#routine-phase")!;
let routinePhaseCompleteSince: number | null = null;
function setRoutinePhaseStatus(text: string, complete: boolean, now: number) {
  if (!debugPhaseOverlay) {
    routinePhase.hidden = true;
    routinePhase.classList.remove("is-fading");
    return;
  }
  routinePhase.textContent = text;
  if (!complete) {
    routinePhaseCompleteSince = null;
    routinePhase.classList.remove("is-fading");
    routinePhase.hidden = false;
    return;
  }
  if (routinePhaseCompleteSince === null) {
    routinePhaseCompleteSince = now;
  }
  const elapsed = now - routinePhaseCompleteSince;
  if (elapsed >= 2500) {
    routinePhase.hidden = true;
    routinePhase.classList.remove("is-fading");
  } else if (elapsed >= 2000) {
    routinePhase.classList.add("is-fading");
  }
}
let activeRoutine: ReturnType<typeof buildTransitionRoutine> | undefined;
const movement = document.querySelector<HTMLSelectElement>("#movement")!;
movement.addEventListener("change", () => {
  renderer.setMovement(movement.value as "standing" | MovementPath);
  loadPattern(patternInput.value);
});
routineCycles.addEventListener("change", () => loadPattern(patternInput.value));

/**
 * Playback is always continuous: scripted routines cover the cold-start, collect,
 * interactive and transition cases.
 */
let mode = "continuous";

let schedule: Schedule | undefined;
let currentPattern: ReturnType<typeof parseSiteswap> | undefined;
/** Last tempo this pattern was given by default, so style changes can re-tune it. */
let lastDefaultTempo = 0;
const PATTERN_WIDTH_PERCENT = 82;
/** A backcross throws wider: the club leaves and lands further from the body. */
const BACKCROSS_PATTERN_WIDTH_PERCENT = 115;
/** Pattern width last applied by default; -1 once the user has saved their own. */
let lastDefaultPatternWidth = PATTERN_WIDTH_PERCENT;
/**
 * Whether the pattern in the box is a turn preset (`5-up 360` and friends). Such a
 * pattern owns its own tempo and width, so the throw-style picker leaves them alone.
 * The test cannot be `schedule.fiveUp360`: inserting a turn into an ordinary pattern
 * sets that too, and blocking the picker there left a pattern switched to backcrosses
 * running at its normal tempo.
 */
let loadedTurnPreset = false;
type InteractiveState = "inactive" | "ready" | "juggling" | "collecting" | "collected";
let interactiveState: InteractiveState = "inactive";
let interactiveHorizonBeat = 4096;
let previousAudioBeat = 0;
let performanceWindowStart = performance.now();
let previousFrameTime = performanceWindowStart;
let performanceFrameCount = 0;
let accumulatedFrameTime = 0;
/** Time the main loop kept the main thread busy over the HUD's window, for adaptive resolution. */
let accumulatedBusyTime = 0;

/**
 * Cuts to one angle of an Auto shot V2 edit: a static angle is laid over the front view as a
 * direction turned with the juggler's facing, so "from behind" stays behind after a 180.
 */
function applyShotAngle(angle: ShotAngle): void {
  if (angle.back) {
    const back = new Vector3(...angle.back).applyAxisAngle(new Vector3(0, 1, 0), renderer.getFacingAfterTurn());
    renderer.setViewAdjustment({ back, zoom: angle.zoom ?? 1, pan: new Vector3() });
  } else {
    renderer.setViewAdjustment(undefined);
  }
  applyCameraView(angle.view);
  renderer.reframe(false);
}

/**
 * How long the stage takes to move to a line's camera when a line is clicked or the timeline
 * scrubbed: a paused routine's beat does not advance, so this move is timed by the clock.
 */
const SEEK_CAMERA_MOVE_MS = 800;

/** The script's camera cuts for the routine on the stage, and the lines and schedule they are for. */
let liveScriptCuts: { cuts: ScriptCameraCut[]; lines: unknown; schedule: unknown } | undefined;
/** The cut the stage last took, -1 before the first. */
let liveCutIndex = -1;
/** The view the stage was on before a script camera took over, to go back to on `camera auto`. */
let viewBeforeScript: CameraView | undefined;
/** A smooth move under way on the stage: timed in beats during playback, by the clock after a seek. */
let liveSmoothMove: (
  SmoothMove & { lastMs?: number } & ({ startBeat: number; endBeat: number } | { startMs: number; durationMs: number })
) | undefined;

/** A smooth camera move: where it started, and where it is heading as last eased (see holdSmoothMove). */
type SmoothMove = { from: ViewFrame; to?: ViewFrame };

/**
 * Holds the camera part way along a smooth move. Where the move is heading is worked out
 * afresh every frame - the new angle as the stage would frame it now - so a venue change, a
 * turn or a re-fit while the move is under way is followed, not jumped to when it ends. A new
 * line frames a little differently from the one before, so that heading is eased towards the
 * fresh fit at the rate a line's own re-fit eases, rather than jumping there on the line's
 * first frame and jolting the camera with it.
 */
function holdSmoothMove(move: SmoothMove, progress: number, deltaSeconds: number): void {
  renderer.releaseViewFrame();
  renderer.reframe(false);
  const fit = renderer.captureViewFrame();
  if (move.to === undefined) {
    move.to = { position: fit.position, target: fit.target };
  } else {
    const alpha = dampingAlpha(deltaSeconds, 5);
    move.to.position.lerp(fit.position, alpha);
    move.to.target.lerp(fit.target, alpha);
  }
  renderer.holdViewFrame(blendViewFrames(move.from, move.to, progress));
}

/** Ends a stage move where it is: the camera is free again, and framed on its view. */
function stopLiveSmoothMove(): void {
  if (liveSmoothMove === undefined) return;
  renderer.releaseViewFrame();
  liveSmoothMove = undefined;
}

/**
 * Lets the viewer's own camera choice win: the script camera's angle is dropped, and the
 * script takes the camera again only at its next camera change.
 */
function releaseScriptCamera(): void {
  stopLiveSmoothMove();
  // Only a script angle lays an adjustment over the stage's view (an export's is its own).
  renderer.setViewAdjustment(undefined);
  viewBeforeScript = undefined;
}

/**
 * Follows the script's camera lines on the stage, as an export does: a cut, or a smooth move
 * over its catches, as playback reaches each one. A jump - a clicked line, a scrub, a restart
 * - always moves smoothly to the camera in force where it lands.
 */
function followScriptCamera(beat: number, now: number): void {
  if (activeRoutineLines === undefined || schedule === undefined) return;
  if (liveScriptCuts?.lines !== activeRoutineLines || liveScriptCuts.schedule !== schedule) {
    const routineSchedule = schedule;
    liveScriptCuts = {
      cuts: buildScriptCameraCuts(
        activeRoutineLines,
        scheduledTurns(routineSchedule).map(turn => ({ launchStartBeat: turn.launchStartBeat, catchEndBeat: turn.resumeBeat + turn.ballCount })),
        routineSchedule.events.map(event => event.catchBeat).filter(Number.isFinite).sort((a, b) => a - b),
        smoothCatchesEachSide(routineSchedule.ballCount),
      ),
      lines: activeRoutineLines,
      schedule: routineSchedule,
    };
    // A new routine starts on the view the stage is on: one without camera lines keeps it.
    liveCutIndex = -1;
    stopLiveSmoothMove();
    viewBeforeScript = undefined;
  }
  const { cuts } = liveScriptCuts;
  let index = -1;
  while (index + 1 < cuts.length && cuts[index + 1].startBeat <= beat) index += 1;
  if (index !== liveCutIndex) {
    // Playback reaching the next cut takes it as written; anything else is a jump.
    const stepped = clock.playing && index === liveCutIndex + 1;
    liveCutIndex = index;
    const cut = index >= 0 ? cuts[index] : undefined;
    const angle = cut?.angle;
    if (angle !== undefined || viewBeforeScript !== undefined) {
      const smooth = stepped ? cut?.endBeat !== undefined : true;
      const from = smooth && renderer.isStaticCameraView(renderer.getCameraView()) ? renderer.captureViewFrame() : undefined;
      stopLiveSmoothMove();
      if (angle !== undefined) {
        viewBeforeScript ??= renderer.getCameraView();
        applyShotAngle(angle);
      } else {
        renderer.setViewAdjustment(undefined);
        applyCameraView(viewBeforeScript!);
        renderer.reframe(false);
        viewBeforeScript = undefined;
      }
      if (from !== undefined && renderer.isStaticCameraView(renderer.getCameraView())) {
        liveSmoothMove = stepped && cut?.endBeat !== undefined
          ? { from, startBeat: cut.startBeat, endBeat: cut.endBeat }
          : { from, startMs: now, durationMs: SEEK_CAMERA_MOVE_MS };
        renderer.holdViewFrame(from);
      }
    }
  }
  if (liveSmoothMove !== undefined) {
    const progress = "startMs" in liveSmoothMove
      ? (now - liveSmoothMove.startMs) / liveSmoothMove.durationMs
      : (beat - liveSmoothMove.startBeat) / (liveSmoothMove.endBeat - liveSmoothMove.startBeat);
    if (progress >= 1) {
      stopLiveSmoothMove();
      // Any of the heading's ease still to run finishes as a line's re-fit does.
      renderer.reframe(clock.playing);
    } else {
      const deltaSeconds = liveSmoothMove.lastMs === undefined ? 0 : (now - liveSmoothMove.lastMs) / 1000;
      liveSmoothMove.lastMs = now;
      holdSmoothMove(liveSmoothMove, progress, deltaSeconds);
    }
  }
}

/**
 * Applies a camera view and keeps the view buttons in step with it. The export needs
 * this of its own: the routine's prop sync runs through loadPattern, which resets the
 * camera to Front, so the chosen view has to be re-applied afterwards.
 */
function applyCameraView(view: CameraView): void {
  renderer.setCameraView(view);
  // A second view takes its zoom from this one, so it follows a view change too.
  secondRenderer?.setZoomSource(view);
  lightCameraButton();
  scheduleAddressSync();
}

let litCamera: CameraView | "none" | undefined;

/**
 * Lights the button of the view the stage is on, or none of them once the viewer has moved a still
 * view's camera: it is no longer Front, say, and pressing Front goes back to it. Checked every
 * frame, as a new pattern or a drag can change it too. The views that move by themselves stay lit.
 */
function lightCameraButton(): void {
  const view = renderer.getCameraView();
  const lit = renderer.isCameraAimed() && renderer.isStaticCameraView(view) ? "none" : view;
  if (lit === litCamera) return;
  litCamera = lit;
  for (const button of cameraButtons) button.setAttribute("aria-pressed", String(button.dataset.camera === lit));
}

cameraButtons.forEach(button => {
  button.addEventListener("click", () => {
    const view = button.dataset.camera as CameraView;
    releaseScriptCamera();
    // Pressing Side or ¾ view while already on it swaps to the juggler's other side; coming
    // to it from another view, or back to it after moving the camera, keeps whichever side was used last.
    if (view === "side" && litCamera === "side") renderer.flipSideView();
    if (view === "three-quarter" && litCamera === "three-quarter") {
      renderer.flipThreeQuarterView();
    }
    if (view === "first-person") renderer.recentrePov();
    // Pressing an orbit while already on it turns it the other way, from where it is.
    if ((view === "orbit" || view === "orbit-2") && renderer.getCameraView() === view) {
      renderer.flipOrbitDirection(view);
      return;
    }
    applyCameraView(view);
  });
});

let labelsVisible = false;
labelsToggle.addEventListener("click", () => {
  labelsVisible = !labelsVisible;
  renderer.setLabelsVisible(labelsVisible);
  labelsToggle.textContent = `Labels: ${labelsVisible ? "On" : "Off"}`;
  labelsToggle.setAttribute("aria-pressed", String(labelsVisible));
  showLabelsLegend();
});

// Beside the Labels button, the throw values in their label colours, in the order each is
// first thrown; shown while the labels are, and not for an imported clip, labelled by prop.
const labelsLegend = document.querySelector<HTMLElement>("#labels-legend")!;
renderer.onLabelOrderChange = order => {
  labelsLegend.replaceChildren(...order.map(({ value, colour }) => {
    const number = document.createElement("span");
    number.textContent = String(value);
    number.style.color = colour;
    return number;
  }));
  showLabelsLegend();
};
/** Siteswaps' throw values as written (a sync pair (left,right) as it reads): the labels' colour order. */
function siteswapLabelOrder(patterns: readonly ParsedSiteswap[]): number[] {
  return patterns.flatMap(pattern => pattern.synchronousPairs
    ? pattern.synchronousPairs.flatMap(pair => [pair.left.value, pair.right.value])
    : pattern.values);
}
function showLabelsLegend(): void {
  labelsLegend.hidden = !labelsVisible || activeLibraryEntry !== undefined || !labelsLegend.childElementCount;
}

let activeRoutineLines: { lineIndex: number, startBeat: number, endBeat: number, style: ThrowStyle, preferFront?: true, synchronous?: true, tempo?: number, patternWidth?: number, location?: LocationId, locationSwitch?: { beat: number, location: LocationId }, camera?: RoutineCameraId, cameraSmooth?: true, cameraSwitch?: RoutineCameraSwitch }[] | undefined;
let activeRoutineActs: { acts: RoutineActSpec[]; index: number; fullScript: string } | undefined;

/**
 * The location a routine line is filmed in at a beat: its own, or, for a turn line that
 * names one (360 lawn), the new one from the middle of its spin on.
 */
function routineLineLocation(
  line: { location?: LocationId; locationSwitch?: { beat: number; location: LocationId } },
  beat: number,
): LocationId | undefined {
  return line.locationSwitch !== undefined && beat >= line.locationSwitch.beat
    ? line.locationSwitch.location
    : line.location;
}

/**
 * Moves the stage mid-line when a turn changes location partway through. Called every
 * frame, but only does anything on a line that has a switch and when the venue differs.
 */
function followRoutineLocationSwitch(
  line: { location?: LocationId; locationSwitch?: { beat: number; location: LocationId } },
  beat: number,
): void {
  if (line.locationSwitch === undefined) return;
  const wanted = routineLineLocation(line, beat) ?? locationBeforeRoutine ?? renderer.getLocation();
  if (wanted !== renderer.getLocation()) setRoutineLocation(routineLineLocation(line, beat));
}

/**
 * The routine's lines as the camera frames them: every line with an end, at its own
 * tempo. The closing stop line has none and only collects the props.
 */
function routineFramingLines(): { start: number; end: number; secondsPerBeat: number }[] | undefined {
  return activeRoutineLines
    ?.filter(line => Number.isFinite(line.endBeat))
    .map(line => ({ start: line.startBeat, end: line.endBeat, secondsPerBeat: 60 / (line.tempo ?? clock.targetTempo) }));
}
let lastHighlightedLine = -1;
/** Script lines the last failed build blamed, drawn red behind the text. */
let routineErrorLines: number[] = [];
/** Beat where the current routine's juggling ends, for the trick-list sign-off. */
let activeRoutineEndBeat: number | undefined;
/** The script the loaded routine was compiled from, so an export can tell if the box moved on. */
let activeRoutineScript: string | undefined;
/** Bumped whenever playback is replaced, so a routine still compiling is dropped. */
let routinePlayToken = 0;

/** The pattern on the stage, as the address names it. */
let addressPattern = "5";
/** The sliders' values as the pattern set them, so the address only names the ones moved since. */
let addressSliderDefaults: Record<string, string> = {};
/** The hash of the link the routine in the script box came from, or was last shared by. */
let addressRoutineHash = "";
let addressSyncTimer: number | undefined;

/** Pattern settings the address carries as a number, by the id of their slider. */
const ADDRESS_SLIDERS = ["pattern-scale", "crossing-spacing", "dwell-adjustment", "release-width", "catch-width", "pattern-width"];
/** Everything else a pattern's address can hold. */
const ADDRESS_SETTINGS = ["pattern", "prop", "spins", "style", "movement", "tempo", "competence", "location", "view"];

function settingValue(id: string): string {
  return document.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!.value;
}

function sliderValues(): Record<string, string> {
  return Object.fromEntries(ADDRESS_SLIDERS.map(id => [id, settingValue(id)]));
}

/** The title the page comes with, for when nothing with a name is on the stage. */
const USUAL_TITLE = document.title;

/** Brings the address up to date once the settings have been still for a moment. */
function scheduleAddressSync(): void {
  window.clearTimeout(addressSyncTimer);
  addressSyncTimer = window.setTimeout(syncAddress, 300);
}

/**
 * Makes the address say what is on the stage, so copying it or reloading brings the same thing
 * back: a pattern with its settings, a catalogue clip, a built-in routine by name, or the link
 * a routine came from. A routine of one's own has no link until Share makes one, so then it
 * names nothing. The page's title names it too.
 */
function syncAddress(): void {
  if (exporting) return;
  const onStage = activeLibraryEntry?.name ?? (activeRoutineLines ? routineName.trim() : "");
  document.title = onStage ? `${onStage} | Juggling Studio` : USUAL_TITLE;
  const url = new URL(window.location.href);
  for (const name of [...ADDRESS_SETTINGS, ...ADDRESS_SLIDERS, "jlab", "routine"]) url.searchParams.delete(name);
  url.hash = "";
  if (activeLibraryEntry) {
    url.searchParams.set("jlab", patternLinkName(activeLibraryEntry));
    url.searchParams.set("location", settingValue("location"));
  } else if (activeRoutineLines) {
    const builtin = builtinRoutines[routineSelect.value];
    if (addressRoutineHash !== "") url.hash = addressRoutineHash;
    else if (builtin?.script === routineEditor.value) url.searchParams.set("routine", routineLinkName(builtin.name));
  } else {
    const set = (name: string, value: string, usual?: string) => {
      if (value !== usual) url.searchParams.set(name, value);
    };
    set("pattern", addressPattern);
    set("prop", settingValue("prop-type"));
    if (settingValue("prop-type") === "club") set("spins", settingValue("club-spin"), "auto");
    const style = settingValue("throw-style");
    set("style", style, "standard");
    set("movement", settingValue("movement"), "standing");
    set("tempo", settingValue("tempo"));
    set("competence", settingValue("competence"), "95");
    set("location", settingValue("location"));
    set("view", renderer.getCameraView(), "front");
    const usual: Record<string, string> = {
      ...addressSliderDefaults,
      // A style picked since the pattern loaded brings its own width.
      "pattern-scale": String(style === "backcross" ? BACKCROSS_PATTERN_WIDTH_PERCENT : PATTERN_WIDTH_PERCENT),
    };
    for (const id of ADDRESS_SLIDERS) set(id, settingValue(id), usual[id]);
  }
  if (url.href !== window.location.href) window.history.replaceState({}, "", url);
}

// Every setting reaches the address through here, whether a hand or a shortcut changed it.
for (const type of ["input", "change"]) {
  document.addEventListener(type, event => {
    const id = (event.target as HTMLElement).id;
    if (ADDRESS_SLIDERS.includes(id) || ["prop-type", "club-spin", "throw-style", "movement", "tempo", "competence", "location"].includes(id)) {
      scheduleAddressSync();
    }
  }, true);
}

/** Puts a picker at a linked value if it has it. The viewer's own remembered choice is left alone. */
function setLinkedSelect(id: string, value: string | null): boolean {
  const select = document.querySelector<HTMLSelectElement>(`#${id}`)!;
  if (value === null || ![...select.options].some(option => option.value === value)) return false;
  select.value = value;
  return true;
}

function applyLinkedProp(prop: string | null): void {
  if (!setLinkedSelect("prop-type", prop)) return;
  renderer.setPropType(propTypeSelect.value as PropKind);
  updatePropLanguage();
}

function applyLinkedLocation(location: string | null): void {
  if (setLinkedSelect("location", location) && isLocation(locationSelect.value)) setStageLocation(locationSelect.value);
}

/** Opens the pattern the page's address asks for, with every setting it names. */
function openLinkedPattern(): void {
  applyLinkedProp(pageQuery.get("prop"));
  if (setLinkedSelect("club-spin", pageQuery.get("spins"))) clubSpinSelect.dispatchEvent(new Event("change"));
  // The pattern takes its width and tempo from the style, so the style goes first.
  setLinkedSelect("throw-style", pageQuery.get("style"));
  if (setLinkedSelect("movement", pageQuery.get("movement"))) renderer.setMovement(movement.value as "standing" | MovementPath);
  applyLinkedLocation(pageQuery.get("location"));
  loadPattern(queryPattern);
  for (const id of ADDRESS_SLIDERS) {
    const value = pageQuery.get(id);
    if (value !== null && Number.isFinite(Number(value))) applySlider(id, value);
  }
  const linkedCompetence = Number(pageQuery.get("competence") ?? NaN);
  if (Number.isFinite(linkedCompetence)) showCompetence(linkedCompetence);
  const linkedTempo = Number(pageQuery.get("tempo") ?? NaN);
  if (Number.isFinite(linkedTempo)) {
    // The slider holds the number to its own range.
    tempo.value = String(linkedTempo);
    tempoOutput.value = `${tempo.value} BPM`;
    clock.tempo = Number(tempo.value);
  }
}

function loadPattern(source: string, options: { keepCamera?: boolean } = {}): void {
  setSky(source);
  // Only the one load straight after a pick-up starts cold.
  const startCold = startNextPatternCold;
  startNextPatternCold = false;
  // A setting that only changes how the pattern looks (club spins, say) keeps the camera the
  // viewer set up. The new schedule re-fits the view it is on by itself; a camera they aimed
  // by hand is put back exactly afterwards, since the re-fit would undo it.
  const keptAim = options.keepCamera && renderer.isCameraAimed() ? renderer.captureViewFrame() : undefined;
  libraryRequest++;
  setRoutineCompetence(undefined);
  setRoutineLocation(undefined);
  // A routine that is still compiling must not take over after this pattern loads.
  routinePlayToken += 1;

  if (activeRoutineLines) {
    activeRoutineLines = undefined;
    syncRoutinePause();
    activeRoutineActs = undefined;
    activeRoutineEndBeat = undefined;
    activeRoutineScript = undefined;
    routineTimelineContainer.style.display = "none";
    clearRoutineHighlight();
    clearTrickOverlay();
  }
  try {
    const normalizedTurnId = source === "5-up 360" ? "5b-5up-360" : source;
    const labelledTurn = /^(\d+) (?:balls|clubs|rings|objects) · (.+)$/.exec(source);
    const turnPreset = turnPresetForId(normalizedTurnId) ??
      (labelledTurn
        ? turnPresetsForBallCount(Number(labelledTurn[1]))
          .find(preset => preset.label === labelledTurn[2])
        : undefined);
    const isFiveUp = !!turnPreset;
    loadedTurnPreset = isFiveUp;
    if (isFiveUp) {
      mode = "continuous";
      document.querySelector<HTMLElement>("#routine-options")!.hidden = true;
      collectThrowsLabel.style.display = "none";
    }
    const rawPatterns = splitSiteswapSequence(
      turnPreset ? turnPreset.ballCount.toString(36) : source,
    );
    if (rawPatterns.length === 0) throw new Error("Enter a siteswap pattern.");

    const parsedPatterns = rawPatterns.map(p => parseSiteswap(p));
    const firstParsed = parsedPatterns[0];
    const validation = validateSiteswap(firstParsed);
    if (!validation.valid) {
      throw new Error(validation.reason);
    }
    for (const p of parsedPatterns) {
      const v = validateSiteswap(p);
      if (!v.valid) throw new Error(v.reason);
      if (v.ballCount !== validation.ballCount) {
        throw new Error(`All patterns must have the same number of objects. Found ${validation.ballCount} and ${v.ballCount}.`);
      }
    }

    const isCollect = mode === "collect";
    const isInteractive = mode === "interactive";
    const isRoutine = mode === "routine";
    if (isInteractive) {
      interactiveHorizonBeat = 4096;
    }
    const requiredCatches = validation.ballCount * 2;

    if (isRoutine && parsedPatterns.length !== 1) throw new Error("Choose one target siteswap for a seamless return routine.");
    const routine = isRoutine && parsedPatterns.length === 1
      ? buildTransitionRoutine(firstParsed, { targetCycles: Number(routineCycles.value), durationBeats: 4096 })
      : undefined;

    if (parsedPatterns.length > 1) {
      schedule = buildChainedSchedule(parsedPatterns, { cyclesPerPattern: 4 });
    } else {
      const options = isCollect
        ? { warmupBeats: 0, throwsCount: requiredCatches }
        : isInteractive
          ? { coldStart: true, durationBeats: interactiveHorizonBeat }
          : { durationBeats: 4096, coldStart: startCold };
      schedule = turnPreset !== undefined
        ? insertTurn(buildSchedule(firstParsed, { durationBeats: 4096 }), turnPreset.id, 0, 300)
        : routine?.schedule ?? buildSchedule(firstParsed, options);
    }

    activeRoutine = routine;
    routinePhase.hidden = !debugPhaseOverlay || (!routine && !isFiveUp);
    currentPattern = firstParsed;
    renderer.setLabelOrder(siteswapLabelOrder(parsedPatterns));
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-pattern]")) {
      button.setAttribute("aria-pressed", String(button.dataset.pattern === source));
    }
    leaveImportedPlayback();
    renderer.setSchedule(schedule);
    const throwStyle = document.querySelector<HTMLSelectElement>("#throw-style")!.value as ThrowStyle;
    renderer.setThrowStyle(throwStyle, -Infinity);
    clock.reset();
    interactiveState = isInteractive ? "ready" : "inactive";
    setPlaybackState(!isInteractive);
    updateInteractiveControls();
    previousAudioBeat = 0;
    patternInput.value = turnPreset
      ? `${propCountPhrase(turnPreset.ballCount)} · ${turnPreset.label}`
      : source;
    updateShiftButtons();
    ballCount.textContent = String(validation.ballCount);
    const turnSelect = document.querySelector<HTMLSelectElement>("#turn-preset")!;
    const previousTurn = turnSelect.value;
    const availableTurns = turnPresetsForBallCount(validation.ballCount);
    turnSelect.innerHTML = availableTurns.length
      ? availableTurns.map(p => `<option value="${p.id}">${p.label}</option>`).join("")
      : '<option value="">No available moves</option>';
    turnSelect.value = availableTurns.find(p => p.id === previousTurn)?.id
      ?? availableTurns.find(p => p.up === validation.ballCount && p.turns === 1)?.id
      ?? availableTurns[0]?.id ?? "";
    document.querySelector<HTMLButtonElement>("#run-turn")!.disabled = !availableTurns.length;
    periodOutput.textContent = firstParsed.synchronousPairs
      ? `${firstParsed.synchronousPairs.length} pair${firstParsed.synchronousPairs.length === 1 ? "" : "s"}`
      : String(firstParsed.values.length);
    collectThrowsOutput.value = String(requiredCatches);
    // The default tempo follows the dwell, so the last pattern's must not carry over.
    applySlider("dwell-adjustment", "0");
    const patternTempo = schedule.fiveUp360?.tempo ?? defaultTempoForSiteswap(firstParsed.values, throwStyle);
    tempo.disabled = isFiveUp;
    const turnInfo = document.querySelector<HTMLElement>("#turn-info")!;
    turnInfo.hidden = !isFiveUp;
    if (schedule.fiveUp360) {
      const move = schedule.fiveUp360;
      document.querySelector<HTMLSelectElement>("#turn-preset")!.value = move.id;
      turnInfo.textContent = `${propAwareText(move.label)} · estimated apex ${move.apexHeight.toFixed(1)} m · ${move.windows.length > 1 ? "two separate 360° turns" : ((move.spinEndBeat - move.spinStartBeat) * 60 / move.tempo).toFixed(2) + " s turn"}`;
    }
    clock.tempo = patternTempo;
    lastDefaultTempo = patternTempo;
    tempo.value = String(patternTempo);
    tempoOutput.value = `${patternTempo} BPM`;

    const canonical = canonicalRotation(parsedPatterns[0].values);
    const settings = getCustomSettings(canonical);
    if (settings) {
      if (settings.patternScale) applySlider("pattern-scale", settings.patternScale);
      lastDefaultPatternWidth = settings.patternScale ? -1 : PATTERN_WIDTH_PERCENT;
      if (settings.crossingSpacing) applySlider("crossing-spacing", settings.crossingSpacing);
      if (settings.dwellAdjustment) applySlider("dwell-adjustment", settings.dwellAdjustment);
      if (settings.releaseWidth) applySlider("release-width", settings.releaseWidth);
      if (settings.catchWidth) applySlider("catch-width", settings.catchWidth);
      if (settings.outsideColumnWidth) applySlider("pattern-width", settings.outsideColumnWidth);
    } else {
      // Reset if no saved settings
      const defaultWidth = throwStyle === "backcross"
        ? BACKCROSS_PATTERN_WIDTH_PERCENT
        : PATTERN_WIDTH_PERCENT;
      lastDefaultPatternWidth = defaultWidth;
      applySlider("pattern-scale", String(defaultWidth));
      applySlider("pattern-width", "15");
      applyPatternFit(parsedPatterns);
    }
    setMillsDepth(undefined);
    if (throwStyle === "millsMess" && parsedPatterns.length === 1 && !isFiveUp) applyMillsDepth(firstParsed);
    // The sliders leave throws already made alone, but a new pattern opens with props in the
    // air, and those still had the last pattern's width and competence.
    renderer.setPatternScale(Number(settingValue("pattern-scale")) / 100, -Infinity);
    renderer.setCompetence(Number(competence.value) / 100, -Infinity);

    message.textContent = isFiveUp
      ? `${propAwareText(schedule.fiveUp360!.label)} · right-hand launch → turn → catch and continue`
      : parsedPatterns.length > 1
      ? `${propCountAdjective(validation.ballCount)} chained routine`
      : isCollect
        ? `${propCountAdjective(validation.ballCount)} cold start · target ${requiredCatches} catches · collect all ${currentPropNames().plural}`
        : isInteractive
          ? `${propCountPhrase(validation.ballCount)} ready · press Start Juggling`
          : isRoutine && routine
            ? `${routine.baselineSource ?? validation.ballCount} → ${firstParsed.source} → ${routine.baselineSource ?? validation.ballCount} · legal connections · ${routineCycles.value} target cycles`
          : `${propCountAdjective(validation.ballCount)} pattern`;
    message.className = "message success";

    // Render one frame so the renderer picks up the correct tempo
    // (lastSecondsPerBeat), then auto-adjust viewport for the new pattern height.
    renderer.render(0, 60 / clock.tempo);
    if (!options.keepCamera) {
      const frontButton = cameraButtons.find(b => b.dataset.camera === "front");
      if (frontButton) frontButton.click();
    } else if (keptAim) {
      renderer.applyViewFrame(keptAim, true);
    }

    addressPattern = turnPreset?.id ?? source;
    addressSliderDefaults = settings ? {} : sliderValues();
    scheduleAddressSync();
  } catch (error) {
    message.textContent = error instanceof Error ? propAwareText(error.message) : "Unable to load this pattern.";
    message.className = "message error";
  }
}

document.querySelector<HTMLButtonElement>("#run-turn")!.addEventListener("click", () => {
  try {
    // A walking juggler stops on the path for the turn and walks on after it.
    if (!schedule || renderer.getDroppedBalls().size) throw new Error(`Get all ${currentPropNames().plural} back in play before starting a turn.`);
    const running = schedule;
    const updated = renderer.withoutStrays(clock.beat, () => insertTurn(running,
      document.querySelector<HTMLSelectElement>("#turn-preset")!.value, clock.beat, clock.targetTempo));
    // The turn is thrown in the style the run is being juggled in, read from the run's own
    // throws: a scripted routine sets its styles per line and the sidebar picker does not
    // follow it, so asking the picker here threw a turn inserted into a backcross line - and
    // every throw after it - as ordinary throws. The picker is still the answer for a run that
    // has no throws left to read, such as one freshly loaded.
    const runStyle = runningThrowStyle(schedule.events, clock.beat)
      ?? (document.querySelector<HTMLSelectElement>("#throw-style")!.value as ThrowStyle);
    renderer.replaceFutureSchedule(updated);
    renderer.adoptRunStyle(runStyle, clock.beat);
    schedule = updated;
    activeRoutine = undefined;
    routinePhase.hidden = !debugPhaseOverlay;
    const info = document.querySelector<HTMLElement>("#turn-info")!;
    info.hidden = false;
    const pendingTurns = scheduledTurns(updated)
      .filter(move => move.id !== "siteswap" && move.resumeBeat > clock.beat)
      .length;
    info.textContent = propAwareText(updated.fiveUp360!.label) + ` · ${pendingTurns} queued · clockwise · right-foot pivot · returns to ` + currentPattern?.source;
    message.textContent = `${pendingTurns} turn${pendingTurns === 1 ? "" : "s"} queued: each will launch, rotate, catch, and continue in order.`;
    message.className = "message success";
    hideSidebarToWatch();
  } catch (error) {
    message.textContent = error instanceof Error ? propAwareText(error.message) : "Unable to queue turn.";
    message.className = "message error";
  }
});

/**
 * A random club colour: any hue, at a fixed saturation and lightness, so it is always a
 * clear, bright colour rather than a muddy or near-black one.
 */
function randomClubColor(): string {
  const hue = Math.random() * 360;
  const saturation = 0.75;
  const lightness = 0.5;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = lightness - chroma / 2 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

const propStorageKey = "juggling.propType";
const clubColorStorageKey = "juggling.clubColor";
const ringColorStorageKey = "juggling.ringColor";
const jlabCollectionStorageKey = "juggling.jlabCollection";
try {
  const savedProp = localStorage.getItem(propStorageKey);
  if (savedProp === "ball" || savedProp === "club" || savedProp === "ring") {
    propTypeSelect.value = savedProp;
    renderer.setPropType(savedProp);
  } else {
    // The picker starts on Clubs, so the scene and the trajectory have to start
    // there too rather than on their own ball default.
    renderer.setPropType(propTypeSelect.value as "ball" | "club" | "ring");
  }
  const savedClubColor = localStorage.getItem(clubColorStorageKey);
  if (savedClubColor && /^#[0-9a-f]{6}$/i.test(savedClubColor)) {
    renderer.clubColor = savedClubColor;
  } else {
    // Until the user picks a colour, each visit starts on a random one. It is not stored, so
    // only a colour they choose themselves sticks.
    renderer.clubColor = randomClubColor();
  }
  const savedRingColor = localStorage.getItem(ringColorStorageKey);
  if (savedRingColor && /^#[0-9a-f]{6}$/i.test(savedRingColor)) {
    renderer.ringColor = savedRingColor;
  }
} catch {
  // Keep defaults when browser storage is unavailable.
}
updatePropLanguage();
propTypeSelect.addEventListener("change", () => {
  renderer.setPropType(propTypeSelect.value as PropKind);
  try {
    localStorage.setItem(propStorageKey, renderer.propType);
  } catch {
    // Selection still works when storage is blocked.
  }
  updatePropLanguage();
  loadPattern(patternInput.value, { keepCamera: true });
  // The prop is part of every build, so the compiled routines have to be redone.
  warmSelectedRoutine();
  warmSavedRoutines();
});

clubSpinSelect.addEventListener("change", () => {
  const val = clubSpinSelect.value;
  setGlobalSpinOverride(val === "auto" ? "auto" : parseInt(val, 10) as SpinOverride);
  loadPattern(patternInput.value, { keepCamera: true });
});

propColorInput.addEventListener("input", () => {
  if (renderer.propType === "ball") return;
  renderer.setPropColor(propColorInput.value);
  try {
    localStorage.setItem(
      renderer.propType === "club" ? clubColorStorageKey : ringColorStorageKey,
      propColorInput.value,
    );
  } catch {
    // Colour still applies when storage is blocked.
  }
});

document.querySelector<HTMLSelectElement>("#throw-style")!.addEventListener("change", event => {
  const style = (event.target as HTMLSelectElement).value as ThrowStyle;
  // Switching away keeps the depth, which the throws still in the air were made with.
  if (style === "millsMess" && currentPattern && !loadedTurnPreset) applyMillsDepth(currentPattern);
  renderer.setThrowStyle(style, clock.beat);
  applyStyleDefaultTempo(style);
  applyStyleDefaultPatternWidth(style);
  // With the style, width and tempo in place, the new style's first throws are kept clear
  // of the old style's still in the air.
  renderer.keepStyleSwitchApart(clock.beat, 60 / clock.targetTempo);
});

/**
 * Widens the pattern when switching to backcrosses, which throw further from the
 * body. A width the user set by hand, or saved for the pattern, is never
 * overwritten.
 */
function applyStyleDefaultPatternWidth(style: ThrowStyle): void {
  if (!currentPattern || loadedTurnPreset) return;
  if (getCustomSettings(canonicalRotation(currentPattern.values))?.patternScale !== undefined) return;
  const slider = document.querySelector<HTMLInputElement>("#pattern-scale");
  if (!slider || Number(slider.value) !== lastDefaultPatternWidth) return;
  const next = style === "backcross"
    ? BACKCROSS_PATTERN_WIDTH_PERCENT
    : PATTERN_WIDTH_PERCENT;
  lastDefaultPatternWidth = next;
  applySlider("pattern-scale", String(next));
}

/**
 * Changes the tempo while juggling, gradually and once every prop already thrown has landed: each
 * was thrown for the tempo before, and sped up or slowed down with a change made under it. A
 * routine's next line still brings its own tempo.
 */
function changeTempo(value: number): void {
  const { beat } = clock;
  clock.easeTempoTo(value, renderer.landingBeat(beat));
  const line = activeRoutineLines?.find(({ startBeat, endBeat }) => beat >= startBeat && beat < endBeat);
  const until = line?.endBeat ?? Infinity;
  const laterLines = (line ? activeRoutineLines! : []).flatMap(({ startBeat, tempo: own }) =>
    startBeat >= until && own !== undefined ? [{ beat: startBeat, secondsPerBeat: 60 / own }] : []);
  renderer.setTempoPlan(beat, 60 / clock.tempo, [...clock.tempoChanges.filter(change => change.beat < until), ...laterLines]);
}

/**
 * Re-tunes the loaded pattern for a new throw style, so switching to backcrosses
 * takes effect immediately. A tempo the user set by hand, or saved for the
 * pattern, is never overwritten.
 */
function applyStyleDefaultTempo(style: ThrowStyle): void {
  if (!currentPattern || loadedTurnPreset) return;
  if (getCustomSettings(canonicalRotation(currentPattern.values))?.tempo !== undefined) return;
  if (clock.targetTempo !== lastDefaultTempo) return;
  const next = defaultTempoForSiteswap(currentPattern.values, style);
  lastDefaultTempo = next;
  changeTempo(next);
  tempo.value = String(next);
  tempoOutput.value = `${next} BPM`;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  loadPattern(patternInput.value);
  if (!message.classList.contains("error")) hideSidebarToWatch();
});

/** The −2 and +2 buttons name the pattern they lead to, and rest when there is none. */
function updateShiftButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-shift]")) {
    const up = button.dataset.shift === "2";
    const next = shiftSiteswap(patternInput.value, up ? 2 : -2);
    button.disabled = next === undefined;
    const label = up ? "2 more props, every throw 2 higher" : "2 fewer props, every throw 2 lower";
    button.title = next === undefined ? label : `${label}: ${next}`;
    button.setAttribute("aria-label", button.title);
    if (up) document.querySelector("#shift-next")!.textContent = next === undefined ? "" : `next: ${next}`;
  }
}
patternInput.addEventListener("input", updateShiftButtons);
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-shift]")) {
  button.addEventListener("click", () => {
    const next = shiftSiteswap(patternInput.value, button.dataset.shift === "2" ? 2 : -2);
    if (next !== undefined) loadPattern(next);
  });
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-pattern]")) {
  button.addEventListener("click", () => {
    loadPattern(button.dataset.pattern!);
    if (!message.classList.contains("error")) hideSidebarToWatch();
  });
}

let exportOverlayActive = false;

function syncKeepScreenOn(): void {
  const keepOn = clock.playing || exportOverlayActive;
  (window as Window & { AndroidApp?: { setKeepScreenOn?: (on: boolean) => void } })
    .AndroidApp?.setKeepScreenOn?.(keepOn);
}

const pauseRoutine = document.querySelector<HTMLButtonElement>("#pause-routine")!;
pauseRoutine.addEventListener("click", () => togglePlayback());

/** Pause sits beside Play Routine only while a routine is on the stage. */
function syncRoutinePause(): void {
  pauseRoutine.hidden = activeRoutineLines === undefined;
  pauseRoutine.textContent = clock.playing ? "Pause" : "Resume";
}

function setPlaybackState(playing: boolean): void {
  if (!playing) jugglingMusic.stop();
  if (clock.playing !== playing) {
    clock.toggle();
  }
  playPause.textContent = clock.playing ? "Pause" : "Play";
  syncRoutinePause();
  syncKeepScreenOn();
}

function updateInteractiveControls(): void {
  const interactive = mode === "interactive";
  interactiveTransport.style.display = interactive ? "flex" : "none";
  playPause.style.display = interactive ? "none" : "inline-block";
  restart.style.display = interactive ? "none" : "inline-block";
  startJuggling.disabled = interactiveState !== "ready";
  stopJuggling.disabled = interactiveState !== "juggling";
  resetJuggling.disabled = !interactive;
}

function startInteractiveJuggling(): void {
  if (mode !== "interactive" || interactiveState !== "ready") return;
  interactiveState = "juggling";
  setPlaybackState(true);
  updateInteractiveControls();
  message.textContent = `${propCountAdjective(schedule?.ballCount ?? 0)} pattern running · press Stop Juggling to collect`;
  message.className = "message success";
}

function stopInteractiveJuggling(): void {
  if (
    mode !== "interactive" ||
    interactiveState !== "juggling" ||
    !schedule ||
    !currentPattern
  ) return;
  const releasedThrows = schedule.events.filter(
    (event) => event.beat <= clock.beat,
  ).length;
  if (releasedThrows === 0) {
    setPlaybackState(false);
    interactiveState = "ready";
    updateInteractiveControls();
    message.textContent = `${propCountPhrase(schedule.ballCount)} ready · no throws to collect`;
    return;
  }
  schedule = buildSchedule(currentPattern, {
    warmupBeats: 0,
    throwsCount: releasedThrows,
  });
  renderer.setSchedule(schedule);
  interactiveState = "collecting";
  setPlaybackState(true);
  updateInteractiveControls();
  message.textContent = "Stopping · catching the last throws";
  message.className = "message success";
}

function resetInteractiveJuggling(): void {
  if (mode !== "interactive") return;
  loadPattern(patternInput.value);
}

function togglePlayback(): void {
  if (!activeLibraryEntry && mode === "interactive") {
    if (interactiveState === "ready") {
      startInteractiveJuggling();
    } else if (interactiveState === "juggling" || interactiveState === "collecting") {
      setPlaybackState(!clock.playing);
    }
    return;
  }
  setPlaybackState(!clock.playing);
}

playPause.addEventListener("click", togglePlayback);
startJuggling.addEventListener("click", startInteractiveJuggling);
stopJuggling.addEventListener("click", stopInteractiveJuggling);
resetJuggling.addEventListener("click", resetInteractiveJuggling);

// H strips the stage back to the juggling: the camera bar, the corner readouts,
// the hint line and the catch count are screen furniture rather than part of the
// pattern, so one key hides them and the same key brings them back.
const stageWrap = document.querySelector<HTMLElement>(".stage-wrap")!;
let overlaysHidden = false;

function toggleOverlays() {
  overlaysHidden = !overlaysHidden;
  stageWrap.classList.toggle("overlays-hidden", overlaysHidden);
}

// The top-right FPS pill is always compact; clicking its ⋯ button reveals the detailed
// renderer stats (frame time, ratio, draws, triangles, geometry, textures, version).
const statsAdvancedStorageKey = "juggling.statsAdvanced";
const hudToggle = document.querySelector<HTMLButtonElement>("#hud-toggle")!;
let statsDetailed = false;
try {
  statsDetailed = localStorage.getItem(statsAdvancedStorageKey) === "true";
} catch {
  // Compact FPS-only pill by default when storage is unavailable.
}

function setStatsDetailed(detailed: boolean) {
  statsDetailed = detailed;
  stageWrap.classList.toggle("stats-detailed", detailed);
  hudToggle.setAttribute("aria-expanded", String(detailed));
  const label = detailed ? "Hide detailed rendering stats" : "Show detailed rendering stats";
  hudToggle.setAttribute("aria-label", label);
  hudToggle.title = label;
  try {
    localStorage.setItem(statsAdvancedStorageKey, detailed ? "true" : "false");
  } catch {
    // The toggle still works when storage is blocked.
  }
}
setStatsDetailed(statsDetailed);
hudToggle.addEventListener("click", () => setStatsDetailed(!statsDetailed));

// The camera bar starts collapsed and unpinned: hovering 📷 slides it out, leaving starts
// a 3 s auto-hide timer, and the 📌 button on the right pins it open. On touch devices,
// tapping 📷 opens it with the same 3 s auto-hide unless pinned. The number keys still
// pick views while it is folded.
const cameraBarPinnedStorageKey = "juggling.cameraBarPinned";
const CAMERA_BAR_AUTOHIDE_MS = 3000;
const stageTopLeft = document.querySelector<HTMLElement>(".stage-top-left")!;
const cameraToolbar = document.querySelector<HTMLElement>(".camera-toolbar")!;
const cameraBarToggle = document.querySelector<HTMLButtonElement>("#camera-bar-toggle")!;
const cameraBarPin = document.querySelector<HTMLButtonElement>("#camera-bar-pin")!;
let cameraBarPinned = false;
try {
  cameraBarPinned = localStorage.getItem(cameraBarPinnedStorageKey) === "pinned";
} catch {
  // Unpinned by default when storage is unavailable.
}
let cameraBarOpen = cameraBarPinned;
let cameraBarHovered = false;
let cameraBarOpenedByHoverAt = 0;
let cameraBarHideTimer: number | undefined;

function clearCameraBarHideTimer() {
  if (cameraBarHideTimer !== undefined) {
    window.clearTimeout(cameraBarHideTimer);
    cameraBarHideTimer = undefined;
  }
}

function scheduleCameraBarAutoHide() {
  clearCameraBarHideTimer();
  if (!cameraBarOpen || cameraBarPinned || cameraBarHovered) return;
  cameraBarHideTimer = window.setTimeout(() => {
    cameraBarHideTimer = undefined;
    if (!cameraBarPinned && !cameraBarHovered && cameraToolbar.querySelector(":focus-visible") === null) {
      setCameraBarOpen(false);
    }
  }, CAMERA_BAR_AUTOHIDE_MS);
}

function setCameraBarOpen(open: boolean) {
  cameraBarOpen = open;
  cameraToolbar.classList.toggle("collapsed", !open);
  stageWrap.classList.toggle("camera-bar-collapsed", !open);
  cameraBarToggle.setAttribute("aria-expanded", String(open));
  const label = open ? "Hide camera views (C)" : "Show camera views (C)";
  cameraBarToggle.setAttribute("aria-label", label);
  cameraBarToggle.title = label;
  if (open) {
    scheduleCameraBarAutoHide();
  } else {
    clearCameraBarHideTimer();
    wakeMenuToggle();
  }
}

function setCameraBarPinned(pinned: boolean) {
  cameraBarPinned = pinned;
  cameraToolbar.classList.toggle("pinned", pinned);
  cameraBarPin.setAttribute("aria-pressed", String(pinned));
  const label = pinned ? "Unpin camera bar (auto-hides after 3 s)" : "Pin camera bar open";
  cameraBarPin.setAttribute("aria-label", label);
  cameraBarPin.title = label;
  try {
    localStorage.setItem(cameraBarPinnedStorageKey, pinned ? "pinned" : "unpinned");
  } catch {
    // The pin still works when storage is blocked.
  }
  if (pinned) {
    clearCameraBarHideTimer();
    if (!cameraBarOpen) setCameraBarOpen(true);
  } else {
    scheduleCameraBarAutoHide();
  }
}

setCameraBarPinned(cameraBarPinned);
setCameraBarOpen(cameraBarOpen);

cameraToolbar.addEventListener("pointerenter", (event) => {
  if (event.pointerType !== "mouse") return;
  cameraBarHovered = true;
  clearCameraBarHideTimer();
  if (!cameraBarOpen) {
    cameraBarOpenedByHoverAt = performance.now();
    setCameraBarOpen(true);
  }
});

cameraToolbar.addEventListener("pointerleave", (event) => {
  if (event.pointerType !== "mouse") return;
  cameraBarHovered = false;
  scheduleCameraBarAutoHide();
});

cameraBarToggle.addEventListener("click", () => {
  // Hovering 📷 on desktop already slides the bar open; ignore an immediate click so
  // clicking 📷 right after hovering does not snap it shut again.
  if (cameraBarOpen && performance.now() - cameraBarOpenedByHoverAt < 350) return;
  setCameraBarOpen(!cameraBarOpen);
});

cameraBarPin.addEventListener("click", () => {
  setCameraBarPinned(!cameraBarPinned);
});

cameraToolbar.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.closest("#camera-bar-toggle, #camera-bar-pin")) return;
  if (cameraBarOpen && !cameraBarPinned && !cameraBarHovered) {
    scheduleCameraBarAutoHide();
  }
});

// The location pin works the same way: hovering 📍 slides the locations out, and leaving
// hides them after 3 s. On touch devices, tapping 📍 toggles it with the same 3 s auto-hide.
const LOCATION_BAR_AUTOHIDE_MS = 3000;
const stageLocationBar = document.querySelector<HTMLElement>(".stage-location-bar")!;
const locationBarToggle = document.querySelector<HTMLButtonElement>("#location-bar-toggle")!;
let locationBarOpen = false;
let locationBarHovered = false;
let locationBarOpenedByHoverAt = 0;
let locationBarHideTimer: number | undefined;

function clearLocationBarHideTimer() {
  if (locationBarHideTimer !== undefined) {
    window.clearTimeout(locationBarHideTimer);
    locationBarHideTimer = undefined;
  }
}

function scheduleLocationBarAutoHide() {
  clearLocationBarHideTimer();
  if (!locationBarOpen || locationBarHovered) return;
  locationBarHideTimer = window.setTimeout(() => {
    locationBarHideTimer = undefined;
    if (!locationBarHovered && stageLocationBar.querySelector(":focus-visible") === null) {
      setLocationBarOpen(false);
    }
  }, LOCATION_BAR_AUTOHIDE_MS);
}

function setLocationBarOpen(open: boolean) {
  locationBarOpen = open;
  stageLocationBar.classList.toggle("collapsed", !open);
  locationBarToggle.setAttribute("aria-expanded", String(open));
  locationBarToggle.setAttribute("aria-label", open ? "Hide locations (L)" : "Show locations (L)");
  if (open) {
    scheduleLocationBarAutoHide();
  } else {
    clearLocationBarHideTimer();
    wakeMenuToggle();
  }
}

stageLocationBar.addEventListener("pointerenter", (event) => {
  if (event.pointerType !== "mouse") return;
  locationBarHovered = true;
  clearLocationBarHideTimer();
  if (!locationBarOpen) {
    locationBarOpenedByHoverAt = performance.now();
    setLocationBarOpen(true);
  }
});

stageLocationBar.addEventListener("pointerleave", (event) => {
  if (event.pointerType !== "mouse") return;
  locationBarHovered = false;
  scheduleLocationBarAutoHide();
});

locationBarToggle.addEventListener("click", () => {
  if (locationBarOpen && performance.now() - locationBarOpenedByHoverAt < 350) return;
  setLocationBarOpen(!locationBarOpen);
});

stageLocationBar.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const button = target.closest<HTMLButtonElement>("button[data-location]");
  if (!button) return;
  const loc = button.dataset.location;
  if (loc && isLocation(loc)) {
    locationSelect.value = loc;
    locationSelect.dispatchEvent(new Event("change"));
  }
  if (locationBarOpen && !locationBarHovered) {
    scheduleLocationBarAutoHide();
  }
});

// On a phone the unfolded bar wraps to as many rows as the screen needs, and the stats
// sit just under it: the stylesheet reads where the bar ends from this.
new ResizeObserver(() => {
  stageWrap.style.setProperty("--camera-bar-bottom", `${stageTopLeft.offsetTop + cameraToolbar.offsetHeight}px`);
}).observe(cameraToolbar);

// The shortcuts live behind a ? in the bottom right: hovering it shows them where there
// is a mouse, and clicking or tapping it pins them open, as a dialog on a phone.
const helpDock = document.querySelector<HTMLElement>(".help-dock")!;
const helpToggle = document.querySelector<HTMLButtonElement>("#help-toggle")!;

function setHelpOpen(open: boolean) {
  helpDock.classList.toggle("open", open);
  helpToggle.setAttribute("aria-expanded", String(open));
}
helpToggle.addEventListener("click", (event) => {
  event.stopPropagation();
  setHelpOpen(!helpDock.classList.contains("open"));
});
helpDock.querySelector<HTMLButtonElement>(".stage-hint-close")!.addEventListener("click", (event) => {
  event.stopPropagation();
  setHelpOpen(false);
});
document.addEventListener("pointerdown", (event) => {
  if (helpDock.classList.contains("open") && !(event.target instanceof Node && helpDock.contains(event.target))) setHelpOpen(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && helpDock.classList.contains("open")) setHelpOpen(false);
});

const aboutDialog = document.querySelector<HTMLDialogElement>("#about-dialog")!;
const aboutLicences = document.querySelector<HTMLDetailsElement>("#about-licences")!;
const aboutLicenceText = document.querySelector<HTMLPreElement>("#about-licence-text")!;
document.querySelector<HTMLButtonElement>("#about-open")!.addEventListener("click", () => {
  setHelpOpen(false);
  aboutDialog.showModal();
});
// Keys typed in the dialog must not reach the playback and camera shortcuts behind it.
aboutDialog.addEventListener("keydown", (event) => event.stopPropagation());
aboutDialog.addEventListener("click", (event) => {
  if (event.target === aboutDialog) aboutDialog.close();
});
// The texts are long, so they are only fetched when asked for.
let licencesLoaded = false;
aboutLicences.addEventListener("toggle", () => {
  if (!aboutLicences.open || licencesLoaded) return;
  licencesLoaded = true;
  void fetch(`${import.meta.env.BASE_URL}licenses.txt`)
    .then(response => {
      if (!response.ok) throw new Error(String(response.status));
      return response.text();
    })
    .then(text => { aboutLicenceText.textContent = text; })
    .catch(() => {
      licencesLoaded = false;
      aboutLicenceText.textContent = "Could not load the licence texts. Close and reopen this section to try again.";
    });
});

// Held WASD / E / Q keys drive smooth per-frame camera movement in animate().
const FLY_KEY_CODES = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE"]);
const flyKeys = new Set<string>();
/** The throw styles on each key: pressing it again moves to its next one. */
const STYLE_KEYS: Record<string, readonly ThrowStyle[] | undefined> = {
  KeyN: ["standard"], KeyB: ["backcross", "albert", "trebla"], KeyO: ["overhead"], KeyM: ["millsMess"],
};
window.addEventListener("keyup", (event) => {
  flyKeys.delete(event.code);
});
window.addEventListener("blur", () => {
  flyKeys.clear();
});

window.addEventListener("keydown", (event) => {
  const target = event.target;
  const editing = target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select, button"));
  // A focused button is not text entry, so the shortcuts that only toggle view
  // state still fire after a click; only real fields own their keystrokes.
  const typing = target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"));

  if (event.code === "KeyF") {
    // F never presses a focused button, so like the view keys it only gives way to a
    // field: straight after clicking Pause, the next F steps a frame.
    if (clock.playing || typing) return;
    event.preventDefault();
    clock.stepFrame();
    return;
  }

  if (event.code === "NumpadAdd" || event.code === "NumpadSubtract") {
    if (event.repeat) return;
    if (editing) return;
    event.preventDefault();
    const speeds = [0.1, 0.25, 0.5, 1, 1.5, 2];
    const currentIndex = speeds.indexOf(Number(speed.value));
    if (event.code === "NumpadAdd" && currentIndex < speeds.length - 1) {
      speed.value = speeds[currentIndex + 1].toString();
      speed.dispatchEvent(new Event("change"));
    } else if (event.code === "NumpadSubtract" && currentIndex > 0) {
      speed.value = speeds[currentIndex - 1].toString();
      speed.dispatchEvent(new Event("change"));
    }
    return;
  }

  // WASD moves the camera horizontally; E / Q moves it up / down (driven smoothly in animate()).
  if (FLY_KEY_CODES.has(event.code)) {
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    flyKeys.add(event.code);
    return;
  }

  // P steps the juggling paths through off, on and remaining.
  if (event.code === "KeyP") {
    if (typing) return;
    event.preventDefault();
    pathsToggle.click();
    return;
  }

  // H hides or brings back the stage's own furniture.
  if (event.code === "KeyH") {
    if (typing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    toggleOverlays();
    return;
  }

  // C folds the camera bar down to its button and back.
  if (event.code === "KeyC") {
    if (typing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setCameraBarOpen(!cameraBarOpen);
    return;
  }

  // Numpad 0 takes the whole page full screen and back. Leaving with Escape works too,
  // as the browser handles that itself.
  if (event.code === "Numpad0") {
    if (typing || event.repeat) return;
    event.preventDefault();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
    return;
  }

  // Tab folds the controls away, exactly as the panel's own toggle does.
  if (event.code === "Tab") {
    if (typing || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    toggleMenu();
    return;
  }

  // L steps through the locations in the picker's order (Shift+L steps back).
  if (event.code === "KeyL") {
    if (typing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const currentIdx = LOCATION_IDS.indexOf(renderer.getLocation());
    const delta = event.shiftKey ? -1 : 1;
    const nextIdx = (currentIdx + delta + LOCATION_IDS.length) % LOCATION_IDS.length;
    locationSelect.value = LOCATION_IDS[nextIdx];
    locationSelect.dispatchEvent(new Event("change"));
    return;
  }

  // R runs the routine in the script box, exactly as the Play Routine button does. It is
  // ignored during an export, which the overlay covers for the mouse but not for the
  // keyboard, and holding it down must not restart the routine once per repeat.
  if (event.code === "KeyR") {
    if (editing || event.repeat || exporting) return;
    event.preventDefault();
    playRoutineBtn.click();
    return;
  }

  if (event.code === "KeyT") {
    if (editing) return;
    event.preventDefault();
    document.querySelector<HTMLButtonElement>("#run-turn")?.click();
    return;
  }

  // Y steps through the throw styles in the picker's order (Shift+Y steps back), and each
  // style has its own key. B has three: backcrosses, body throws, then reverse body throws.
  const keyStyles = STYLE_KEYS[event.code];
  if (event.code === "KeyY" || keyStyles !== undefined) {
    if (typing || event.repeat || exporting || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const picker = document.querySelector<HTMLSelectElement>("#throw-style")!;
    if (keyStyles !== undefined) {
      picker.value = keyStyles[(keyStyles.indexOf(picker.value as ThrowStyle) + 1) % keyStyles.length];
    } else {
      const count = picker.options.length;
      picker.selectedIndex = (picker.selectedIndex + (event.shiftKey ? -1 : 1) + count) % count;
    }
    picker.dispatchEvent(new Event("change"));
    return;
  }

  // Number keys pick the camera views in the toolbar's own order. These keep
  // working while a button is focused, because a click leaves focus on it, but
  // never while typing into a field.
  // The arrow keys slide the shot, as a right-drag does; a field keeps them for itself.
  const nudge: Record<string, [number, number] | undefined> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
  };
  const nudgeBy = nudge[event.code];
  if (nudgeBy !== undefined && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    renderer.nudgeCamera(nudgeBy[0], nudgeBy[1]);
    return;
  }

  const cameraKey = cameraKeyViews[event.code];
  if (cameraKey !== undefined) {
    // Modifiers are left alone so browser shortcuts such as Ctrl+1 keep working.
    if (typing || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    cameraButtons.find(button => button.dataset.camera === cameraKey)?.click();
    return;
  }

  if (event.code !== "Space" || event.repeat) {
    return;
  }
  if (editing) {
    return;
  }
  event.preventDefault();
  togglePlayback();
});

restart.addEventListener("click", () => {
  jugglingMusic.stop();
  clock.reset();
  previousAudioBeat = 0;
});

// The sound button mutes everything: the catches, the music and the place's own sound. The
// sliders keep their levels for when it is turned back on.
let soundOn = true;
function applySound(): void {
  jugglingAudio.setEnabled(soundOn);
  ambience.setVolume(soundOn ? Number(ambienceVolume.value) / 100 : 0);
  jugglingMusic.setVolume(soundOn ? Number(musicVolume.value) / 100 : 0);
  soundToggle.textContent = soundOn ? "🔊" : "🔇";
  soundToggle.setAttribute("aria-pressed", String(!soundOn));
  soundToggle.setAttribute("aria-label", soundOn ? "Mute sound" : "Turn sound on");
  soundToggle.title = soundOn ? "Sound on: click to mute" : "Sound muted: click to turn on";
}
soundToggle.addEventListener("click", () => {
  soundOn = !soundOn;
  applySound();
  if (soundOn) void ambience.unlock();
});

// The Paths button steps through off, the whole path, and only the part still to fly.
const PATH_MODES = ["Off", "On", "Remaining"] as const;
let pathMode = 0;
pathsToggle.addEventListener("click", () => {
  pathMode = (pathMode + 1) % PATH_MODES.length;
  const visible = pathMode !== 0;
  renderer.setPathsVisible(visible, PATH_MODES[pathMode] === "Remaining");
  pathsToggle.textContent = `Paths: ${PATH_MODES[pathMode]}`;
  pathsToggle.setAttribute("aria-pressed", String(visible));
});

volume.addEventListener("input", () => {
  const value = Number(volume.value);
  jugglingAudio.setVolume(value / 100);
  volumeOutput.value = `${value}%`;
});

document.querySelector<HTMLInputElement>("#headphones-3d")!.addEventListener("change", (event) => {
  jugglingAudio.hrtf = (event.target as HTMLInputElement).checked;
});

const ambienceVolume = document.querySelector<HTMLInputElement>("#ambience-volume")!;
const ambienceVolumeOutput = document.querySelector<HTMLOutputElement>("#ambience-volume-output")!;
ambienceVolume.addEventListener("input", () => {
  const value = Number(ambienceVolume.value);
  ambience.setVolume(soundOn ? value / 100 : 0);
  ambienceVolumeOutput.value = `${value}%`;
  if (value > 0 && soundOn) void ambience.unlock();
});

const musicEnabled = document.querySelector<HTMLInputElement>("#music-enabled")!;
const musicVolume = document.querySelector<HTMLInputElement>("#music-volume")!;
const musicVolumeOutput = document.querySelector<HTMLOutputElement>("#music-volume-output")!;

musicEnabled.addEventListener("change", () => {
  jugglingMusic.setEnabled(musicEnabled.checked);
});

musicVolume.addEventListener("input", () => {
  const value = Number(musicVolume.value);
  jugglingMusic.setVolume(soundOn ? value / 100 : 0);
  musicVolumeOutput.value = `${value}%`;
});

const saveMusicBtn = document.querySelector<HTMLButtonElement>("#save-music")!;
saveMusicBtn.addEventListener("click", () => { void saveRoutineMusic(); });
const musicThemeButtons = document.querySelectorAll<HTMLButtonElement>("#music-theme-buttons button");
musicThemeButtons.forEach(button => {
  button.addEventListener("click", () => {
    const theme = button.getAttribute("data-theme");
    if (!isMusicTheme(theme)) return;
    jugglingMusic.setTheme(theme);
    musicThemeButtons.forEach(candidate => {
      candidate.setAttribute("aria-pressed", String(candidate === button));
    });
    message.textContent = `${MUSIC_THEME_LABELS[theme]} music theme selected.`;
    message.className = "message success";
  });
});

window.addEventListener(
  "pointerdown",
  () => {
    if (jugglingAudio.enabled) {
      void jugglingAudio.unlock();
    }
    if (jugglingMusic.enabled) {
      void jugglingMusic.unlock();
    }
    if (ambience.volume > 0) void ambience.unlock();
  },
  { once: true },
);

// Silence every live AudioContext when the tab is hidden/minimised or the Android WebView
// moves into the background, and resume smoothly when it comes back into view.
let hostBackgrounded = false;
function syncAudioBackgroundState(): void {
  const hidden = hostBackgrounded || document.hidden;
  jugglingAudio.setBackgrounded(hidden);
  jugglingMusic.setBackgrounded(hidden);
  ambience.setBackgrounded(hidden);
}
(window as Window & { __setAppBackgrounded?: (hidden: boolean) => void }).__setAppBackgrounded = (hidden: boolean) => {
  hostBackgrounded = hidden;
  syncAudioBackgroundState();
};
document.addEventListener("visibilitychange", syncAudioBackgroundState);
window.addEventListener("pagehide", () => {
  jugglingAudio.setBackgrounded(true);
  jugglingMusic.setBackgrounded(true);
  ambience.setBackgrounded(true);
});
window.addEventListener("pageshow", syncAudioBackgroundState);
syncAudioBackgroundState();

const dwellSlider = document.querySelector<HTMLInputElement>("#dwell-adjustment")!;
const dwellOutput = document.querySelector<HTMLOutputElement>("#dwell-output")!;
dwellSlider.addEventListener("input", () => {
  const val = Number(dwellSlider.value) / 100;
  setDwellAdjustment(val);
  dwellOutput.value = `${val > 0 ? '+' : ''}${val.toFixed(2)} beats`;
});

const crossingSpacingSlider = document.querySelector<HTMLInputElement>("#crossing-spacing")!;
const spacingOutput = document.querySelector<HTMLOutputElement>("#spacing-output")!;
crossingSpacingSlider.addEventListener("input", () => {
  setCrossingSpacing(Number(crossingSpacingSlider.value) / 1000);
  spacingOutput.value = `${(Number(crossingSpacingSlider.value) / 10).toFixed(1)} cm`;
});

const releaseWidthSlider = document.querySelector<HTMLInputElement>("#release-width")!;
const releaseOutput = document.querySelector<HTMLOutputElement>("#release-output")!;
releaseWidthSlider.addEventListener("input", () => {
  setReleaseWidth(Number(releaseWidthSlider.value) / 100);
  releaseOutput.value = `${releaseWidthSlider.value} cm`;
});

const catchWidthSlider = document.querySelector<HTMLInputElement>("#catch-width")!;
const catchOutput = document.querySelector<HTMLOutputElement>("#catch-output")!;
catchWidthSlider.addEventListener("input", () => {
  setCatchWidth(Number(catchWidthSlider.value) / 100);
  catchOutput.value = `${catchWidthSlider.value} cm`;
});

const patternScaleSlider = document.querySelector<HTMLInputElement>("#pattern-scale")!;
const scaleOutput = document.querySelector<HTMLOutputElement>("#scale-output")!;
patternScaleSlider.addEventListener("input", () => {
  const scale = Number(patternScaleSlider.value) / 100;
  setPatternScale(scale);
  renderer.setPatternScale(scale, clock.beat);
  scaleOutput.value = `${patternScaleSlider.value}%`;
});

const patternWidth = document.querySelector<HTMLInputElement>("#pattern-width")!;
const widthOutput = document.querySelector<HTMLOutputElement>("#width-output")!;
patternWidth.addEventListener("input", () => {
  setOutsideColumnWidth(Number(patternWidth.value) / 100);
  widthOutput.value = `${patternWidth.value} cm`;
});

tempo.addEventListener("input", () => {
  changeTempo(Number(tempo.value));
  tempoOutput.value = `${tempo.value} BPM`;
});

// Music Storyline Buttons
const musicPhaseButtons = document.querySelectorAll<HTMLButtonElement>("#music-phase-buttons button");
musicPhaseButtons.forEach(btn => {
  btn.addEventListener("click", () => {
    const phase = btn.getAttribute("data-phase");
    if (phase) {
      jugglingMusic.setSongPhase(phase);
      musicPhaseButtons.forEach(button => button.setAttribute("aria-pressed", String(button === btn)));
      message.textContent = phase === "AUTO" ? "Music follows the routine." : `Music arrangement: ${btn.textContent}.`;
      message.className = "message success";
    }
  });
});

const applySlider = (id: string, val: string) => {
  const el = document.querySelector<HTMLInputElement>("#" + id);
  if (el) { el.value = val; el.dispatchEvent(new Event("input")); }
};

/**
 * Puts the sliders where a pattern juggles clear: its usual settings, with the count's own
 * catch width or the narrowest clear one, or a preset for a pattern that still collides.
 * One that only perfect throws clear is played at 100 % until another pattern loads, unless
 * the skill is set below the usual 95 %. Chained patterns share the widest catch any needs.
 */
function applyPatternFit(patterns: ParsedSiteswap[]): void {
  const width = Math.max(...patterns.map(pattern => patternCatchWidthCm(pattern, currentProp())));
  const usual = { ...USUAL_FIT, catchWidth: width / 100 };
  const style = document.querySelector<HTMLSelectElement>("#throw-style")!.value;
  const { fit, perfect } = patterns.length === 1 && style === "standard"
    ? patternFit(patterns[0], usual, Number(competence.value) === 100 ? [1] : CHECKED_COMPETENCES)
    : { fit: usual, perfect: false };
  if (fit !== usual) {
    lastDefaultPatternWidth = Math.round(fit.patternScale * 100);
    applySlider("pattern-scale", String(lastDefaultPatternWidth));
  }
  applySlider("catch-width", String(Math.round(fit.catchWidth * 100)));
  applySlider("release-width", String(Math.round(fit.releaseWidth * 100)));
  applySlider("crossing-spacing", String(Math.round(fit.crossingSpacing * 1000)));
  applySlider("dwell-adjustment", String(Math.round(fit.dwell * 100)));
  if (perfect && Number(competence.value) >= 95) setRoutineCompetence(100);
}

/** Moves a Mills Mess that collides into deeper lanes, or on to perfect throws, as applyPatternFit does. */
function applyMillsDepth(pattern: ParsedSiteswap): void {
  const { fit, perfect } = patternFit(pattern, { ...liveFit(), millsDepth: undefined },
    Number(competence.value) === 100 ? [1] : CHECKED_COMPETENCES, "millsMess");
  setMillsDepth(fit.millsDepth);
  if (perfect && Number(competence.value) >= 95) setRoutineCompetence(100);
}

const resetSettingsBtn = document.querySelector("#reset-settings");
if (resetSettingsBtn) {
  resetSettingsBtn.addEventListener("click", () => {
    const style = document.querySelector<HTMLSelectElement>("#throw-style")?.value;
    const defaultWidth = style === "backcross"
      ? BACKCROSS_PATTERN_WIDTH_PERCENT
      : PATTERN_WIDTH_PERCENT;
    lastDefaultPatternWidth = defaultWidth;
    applySlider("pattern-scale", String(defaultWidth));
    applySlider("pattern-width", "15"); // outside column width
    if (currentPattern) applyPatternFit([currentPattern]);
    message.textContent = "Sliders reset to defaults.";
    message.className = "message success";
  });
}

const saveTempoBtn = document.querySelector("#save-tempo");
if (saveTempoBtn) {
  saveTempoBtn.addEventListener("click", () => {
    if (currentPattern) {
      const canonical = canonicalRotation(currentPattern.values);
      saveCustomSettings(canonical, {
        tempo: clock.targetTempo,
        patternScale: document.querySelector<HTMLInputElement>("#pattern-scale")!.value,
        crossingSpacing: document.querySelector<HTMLInputElement>("#crossing-spacing")!.value,
        dwellAdjustment: document.querySelector<HTMLInputElement>("#dwell-adjustment")!.value,
        releaseWidth: document.querySelector<HTMLInputElement>("#release-width")!.value,
        catchWidth: document.querySelector<HTMLInputElement>("#catch-width")!.value,
        outsideColumnWidth: document.querySelector<HTMLInputElement>("#pattern-width")!.value
      });
      forgetBuiltRoutine();
      message.textContent = `Settings saved for pattern ${canonical}`;
      message.className = "message success";
    }
  });
}

const exportTemposBtn = document.querySelector("#export-tempos");
if (exportTemposBtn) {
  exportTemposBtn.addEventListener("click", () => {
    const json = exportCustomTempos();
    const data = JSON.parse(json);
    data.__propType = document.querySelector<HTMLSelectElement>("#prop-type")!.value;
    data.__outsideColumnWidth = document.querySelector<HTMLInputElement>("#pattern-width")!.value;
    data.__patternScale = document.querySelector<HTMLInputElement>("#pattern-scale")!.value;
    data.__crossingSpacing = document.querySelector<HTMLInputElement>("#crossing-spacing")!.value;
    data.__dwellAdjustment = document.querySelector<HTMLInputElement>("#dwell-adjustment")!.value;
    data.__releaseWidth = document.querySelector<HTMLInputElement>("#release-width")!.value;
    data.__catchWidth = document.querySelector<HTMLInputElement>("#catch-width")!.value;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "custom_tempos.json";
    a.click();
    URL.revokeObjectURL(url);
  });
}

const importTemposBtn = document.querySelector<HTMLButtonElement>("#import-tempos-btn");
const importTemposInput = document.querySelector<HTMLInputElement>("#import-tempos");
if (importTemposBtn && importTemposInput) {
  importTemposBtn.addEventListener("click", () => importTemposInput.click());
  importTemposInput.addEventListener("change", (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (ev: ProgressEvent<FileReader>) => {
        if (ev.target?.result) {
          const data = JSON.parse(ev.target.result as string);
          if (data.__propType) {
            const pt = document.querySelector<HTMLSelectElement>("#prop-type")!;
            pt.value = data.__propType;
            pt.dispatchEvent(new Event("change"));
          }
          if (data.__releaseWidth) {
            const rw = document.querySelector<HTMLInputElement>("#release-width")!;
            rw.value = data.__releaseWidth;
            rw.dispatchEvent(new Event("input"));
          }
          if (data.__catchWidth) {
            const cw = document.querySelector<HTMLInputElement>("#catch-width")!;
            cw.value = data.__catchWidth;
            cw.dispatchEvent(new Event("input"));
          }
          if (data.__dwellAdjustment) {
            const da = document.querySelector<HTMLInputElement>("#dwell-adjustment")!;
            da.value = data.__dwellAdjustment;
            da.dispatchEvent(new Event("input"));
          }
          if (data.__crossingSpacing) {
            const cs = document.querySelector<HTMLInputElement>("#crossing-spacing")!;
            cs.value = data.__crossingSpacing;
            cs.dispatchEvent(new Event("input"));
          }
          if (data.__patternScale) {
            const ps = document.querySelector<HTMLInputElement>("#pattern-scale")!;
            ps.value = data.__patternScale;
            ps.dispatchEvent(new Event("input"));
          }
          if (data.__outsideColumnWidth) {
            const pw = document.querySelector<HTMLInputElement>("#pattern-width")!;
            pw.value = data.__outsideColumnWidth;
            pw.dispatchEvent(new Event("input"));
          }
          delete data.__propType;
          delete data.__outsideColumnWidth;
          delete data.__patternScale;
          delete data.__crossingSpacing;
          delete data.__dwellAdjustment;
          delete data.__releaseWidth;
          delete data.__catchWidth;
          importCustomTempos(JSON.stringify(data));
          forgetBuiltRoutine();
          message.textContent = "Settings and custom tempos imported successfully.";
          message.className = "message success";
          loadPattern(patternInput.value); // Reload current pattern to apply updated tempos
        }
      };
      reader.readAsText(file);
    }
  });
}

speed.addEventListener("change", () => {
  clock.speed = Number(speed.value);
});

const frameRateCap = document.querySelector<HTMLSelectElement>("#frame-rate-cap")!;
// A 120 Hz phone would otherwise draw twice the frames for the same motion, and run hot.
if (touchFirstDevice) frameRateCap.value = "60";
rememberSelect(frameRateCap, "juggling.frameRateCap");
// The frame-rate lock lives on the FPS readout: the select sits invisibly over it,
// so a click opens the native list there, and the badge says which is in force.
const fpsCapBadge = document.querySelector<HTMLElement>("#fps-cap-badge")!;
function updateFpsCapBadge(): void {
  const cap = Number(frameRateCap.value);
  fpsCapBadge.textContent = cap > 0 ? "LOCK" : "";
  fpsCapBadge.hidden = cap <= 0;
  fpsCapBadge.classList.toggle("is-locked", cap > 0);
}
frameRateCap.addEventListener("change", updateFpsCapBadge);
updateFpsCapBadge();
/** When the next capped frame is due; only read while a cap is set. */
let nextCappedFrameAt = 0;

/** The live loop. An error costs the frame it happened in, not every frame after it. */
function animate(now: number): void {
  // An export drives render() itself, frame by frame, and resumes this loop when
  // it finishes, so the two never touch the renderer at the same time.
  if (exporting) return;
  try {
    drawLiveFrame(now);
  } catch (error) {
    // The sounds up to here are let go, or they would all play at once when frames come back.
    previousAudioBeat = clock.beat;
    reportFrameError(error, now);
  }
  requestAnimationFrame(animate);
}

/** How long before the same error is reported again, since a lasting one comes back every frame. */
const FRAME_ERROR_REPEAT_MS = 10_000;
let lastFrameError = { text: "", at: 0 };

function reportFrameError(error: unknown, now: number): void {
  const text = error instanceof Error ? error.message : String(error);
  if (text === lastFrameError.text && now - lastFrameError.at < FRAME_ERROR_REPEAT_MS) return;
  lastFrameError = { text, at: now };
  console.error("A frame could not be drawn:", error);
  message.textContent = `Something went wrong while drawing: ${text}. If the picture stays stuck, reload the page.`;
  message.className = "message error";
}

function drawLiveFrame(now: number): void {
  const callbackStart = performance.now();
  saveCameraNow(now);
  lightCameraButton();
  preloadWhenIdle(now);
  // A cap skips display refreshes rather than timing frames itself, so frames stay on
  // vsync. The 1 ms slack stops rAF jitter from dropping a frame that is only just due.
  // Motion is time-based, so skipped refreshes change smoothness, never speed.
  const cap = Number(frameRateCap.value);
  if (cap > 0) {
    const interval = 1000 / cap;
    if (now < nextCappedFrameAt - 1) return;
    // Keep a steady cadence, but never fall more than a frame behind (after a stall)
    // or run more than a frame ahead (a display a touch faster than the cap).
    nextCappedFrameAt = Math.min(Math.max(nextCappedFrameAt, now - interval) + interval, now + interval);
  }
  const frameDuration = Math.min(now - previousFrameTime, 250);
  previousFrameTime = now;
  performanceFrameCount += 1;
  accumulatedFrameTime += frameDuration;

  if (flyKeys.size > 0) {
    const right = (flyKeys.has("KeyD") ? 1 : 0) - (flyKeys.has("KeyA") ? 1 : 0);
    const forward = (flyKeys.has("KeyW") ? 1 : 0) - (flyKeys.has("KeyS") ? 1 : 0);
    const up = (flyKeys.has("KeyE") ? 1 : 0) - (flyKeys.has("KeyQ") ? 1 : 0);
    if (right !== 0 || forward !== 0 || up !== 0) {
      renderer.moveCamera(right, forward, up, frameDuration / 1000);
    }
  }

  const beat = clock.update(now);
  const turnMoves = schedule ? scheduledTurns(schedule) : [];

  if (activeRoutineLines) {
    if (clock.playing || document.activeElement !== routineTimeline) {
      routineTimeline.value = beat.toString();
    }
    const activeIndex = activeRoutineLines.findIndex(l => beat >= l.startBeat && beat < l.endBeat);
    const active = activeIndex >= 0 ? activeRoutineLines[activeIndex] : undefined;
    if (active && active.lineIndex !== lastHighlightedLine) {
      highlightRoutineLine(active.lineIndex);
      lastHighlightedLine = active.lineIndex;
      if (active.tempo !== undefined) {
         clock.tempo = active.tempo;
         tempo.value = String(active.tempo);
         tempoOutput.value = `${active.tempo} BPM`;
      }
      if (active.patternWidth !== undefined) {
         applySlider("pattern-scale", String(active.patternWidth));
      }
      // A location line in the script moves the routine to that venue from the line below
      // it on; a line with none in force is filmed in the Location picker's own choice.
      setRoutineLocation(routineLineLocation(active, beat));
      // The line's style owns the stance as well as the throws, so the arms and
      // held clubs wait where this line's throws come from. The camera re-fits to
      // this line's own pattern, the way pressing Front does, so a section change
      // zooms to the fit the line needs instead of keeping the previous framing.
      renderer.setRestingThrowStyle(active.style);
      // An ease needs a moving clock to be reachable, so a paused reframe - a routine
      // parked at its first beat, a scrub, a slider - jumps straight to the line's fit
      // rather than starting an ease that would never advance.
      renderer.reframe(clock.playing, {
        start: active.startBeat,
        end: active.endBeat,
        secondsPerBeat: 60 / clock.tempo,
      });
    } else if (!active && lastHighlightedLine !== -1) {
      renderRoutineOverlay(-1);
      lastHighlightedLine = -1;
    }
    // A turn that changes location (360 lawn) does it mid-spin, inside its own line.
    if (active) followRoutineLocationSwitch(active, beat);
    // The script's own cameras, after the line's re-fit so a cut on a line start wins.
    followScriptCamera(beat, now);
    // The list is the routine so far: a line's name goes up white as that line starts,
    // turns green as it lands, and fades out once the routine finishes.
    updateTrickOverlay(beat, now);
  }

  const displayedMove = turnMoves.find(move =>
    beat < move.resumeBeat + move.ballCount
  ) ?? turnMoves.at(-1);
  if (displayedMove && renderer.getDroppedBalls().size === 0) {
    const move = displayedMove;
    const moveLabel = propAwareText(move.label);
    const complete = beat >= move.resumeBeat + move.ballCount;
    const text = move.id === "siteswap"
      ? (beat < move.launchStartBeat ? moveLabel + " · setting up"
        : beat < move.resumeBeat ? "Running " + moveLabel
        : !complete ? "Catching and resuming the pattern"
        : moveLabel + " complete")
      : (() => {
        const turning = move.windows.find(w => beat >= w.startBeat && beat < w.endBeat);
        return beat < move.launchStartBeat ? moveLabel + " · setting up"
          : turning ? `${turning.turns * 360}° turn · ${turning.airborne} airborne · ${move.ballCount - turning.airborne} held`
          : beat < move.spinStartBeat ? `Throwing ${move.up} high · right hand first`
          : beat < move.spinEndBeat ? "Catch two · prepare the second turn"
          : !complete ? "Catching and resuming the pattern"
          : moveLabel + " complete";
      })();
    setRoutinePhaseStatus(text, complete, now);
  }
  if (activeRoutine) {
    const complete = beat >= activeRoutine.targetEndBeat + activeRoutine.connectionOut.length;
    const text = beat < activeRoutine.targetStartBeat
      ? "Default pattern · preparing transition"
      : beat < activeRoutine.targetEndBeat
        ? "Target pattern · " + currentPattern?.source
        : !complete
          ? "Connecting back to default"
          : "Default pattern · transition complete";
    setRoutinePhaseStatus(text, complete, now);
  }
  if (schedule && clock.playing) {
    jugglingAudio.process(
      schedule,
      previousAudioBeat,
      beat,
      60 / clock.tempo,
      renderer.getDroppedBalls(),
      (hand) => renderer.handSoundPlace(hand),
    );
    // The other jugglers in the gym, quietly, from where the camera hears them.
    jugglingAudio.playBackground(renderer.takeBackgroundSounds());
    jugglingMusic.process(
      schedule,
      previousAudioBeat,
      beat,
      60 / clock.tempo,
      activeRoutineLines,
      activeRoutineEndBeat,
      clock.speed,
    );
    if (renderer.isFullyStopped(beat, 60 / clock.tempo)) {
      if (activeRoutineActs && activeRoutineActs.index + 1 < activeRoutineActs.acts.length) {
        activeRoutineActs.index += 1;
        const nextAct = activeRoutineActs.acts[activeRoutineActs.index];
        void playRoutineAct(nextAct, true, activeRoutineActs.fullScript);
      } else {
        setPlaybackState(false);
        if (message.classList.contains("error")) {
          if (mode === "interactive") { interactiveState = "collected"; updateInteractiveControls(); }
        } else if (mode === "collect" && schedule) {
          message.textContent = `Success · ${schedule.ballCount * 2} catches · all ${propCountPhrase(schedule.ballCount)} collected`;
          message.className = "message success";
        } else if (mode === "interactive" && interactiveState === "collecting") {
          interactiveState = "collected";
          updateInteractiveControls();
          message.textContent = `Stopped · all ${propCountPhrase(schedule.ballCount)} collected · press Reset to return to the start`;
          message.className = "message success";
        }
      }
    }
  }
  // The place's own sound plays while the routine does, and follows it from venue to venue.
  // The scene's time is what the beach's waves follow, so each crash is heard as its wave breaks.
  // Juggling Lab patterns play silently.
  ambience.update(renderer.getLocation(), clock.playing && !activeLibraryClip, renderer.getEnvironmentSeconds(), renderer.wavePan());
  // An audience claps each turn once it is caught, and the routine when it ends, unless a prop
  // has been dropped.
  if (clock.playing && beat > previousAudioBeat && renderer.getDroppedBalls().size === 0) {
    for (const move of turnMoves) {
      const at = applauseBeat(move);
      if (at > previousAudioBeat && at <= beat) ambience.applaud(turnApplause(move.turns));
    }
    if (activeRoutineEndBeat !== undefined && activeRoutineEndBeat > previousAudioBeat && activeRoutineEndBeat <= beat) {
      ambience.applaud(1.3);
    }
  }
  previousAudioBeat = beat;
  if (
    mode === "interactive" &&
    interactiveState === "juggling" &&
    currentPattern &&
    beat >= interactiveHorizonBeat - 128
  ) {
    interactiveHorizonBeat += 4096;
    schedule = buildSchedule(currentPattern, {
      coldStart: true,
      durationBeats: interactiveHorizonBeat,
    });
    renderer.setSchedule(schedule);
  } else if (!activeLibraryEntry && mode !== "interactive" && beat >= 4000) {
    clock.reset();
    previousAudioBeat = 0;
  }
  beatOutput.textContent = clock.beat.toFixed(2);
  // Outside a routine the main juggler can knock, and be knocked by, the gym's jugglers. A
  // routine leaves them out, so it plays and exports the same every time.
  renderer.setGymLive(activeRoutineLines === undefined);
  renderer.render(clock.beat, 60 / clock.tempo);

  const performanceWindow = now - performanceWindowStart;
  if (performanceWindow >= 500) {
    const renderStats = renderer.getRenderStats();
    const fps = (performanceFrameCount * 1000) / performanceWindow;
    const averageFrameTime =
      accumulatedFrameTime / Math.max(performanceFrameCount, 1);
    fpsOutput.textContent = fps.toFixed(0);
    // A window much longer than the 500 ms it is meant to be is a hidden tab or a stall, not
    // the GPU falling behind, so it says nothing about the resolution.
    if (adaptiveResolution && performanceWindow < 1000) {
      const busyShare = accumulatedBusyTime / performanceWindow;
      renderer.setPixelRatioCap(adaptiveResolution.update(fps, busyShare, now, cap > 0 ? cap : 60));
    }
    accumulatedBusyTime = 0;
    frameTimeOutput.textContent = `${averageFrameTime.toFixed(1)} ms`;
    pixelRatioOutput.textContent = renderStats.pixelRatio.toFixed(2);
    drawCallsOutput.textContent = String(renderStats.drawCalls);
    trianglesOutput.textContent = renderStats.triangles.toLocaleString();
    geometriesOutput.textContent = String(renderStats.geometries);
    texturesOutput.textContent = String(renderStats.textures);
    performanceWindowStart = now;
    performanceFrameCount = 0;
    accumulatedFrameTime = 0;
  }
  accumulatedBusyTime += performance.now() - callbackStart;
}

let libraryRequest = 0;
let activeLibraryEntry: ImportedEntry | undefined;
/** The clip behind the active catalogue entry; a Short export needs its loop length. */
let activeLibraryClip: ImportedClip | undefined;
let catalogue: ImportedCatalogue | undefined;
const libraryCollection = document.querySelector<HTMLSelectElement>("#jlab-collection")!;
const librarySearch = document.querySelector<HTMLInputElement>("#jlab-search")!;
const librarySelect = document.querySelector<HTMLSelectElement>("#jlab-pattern")!;
const libraryRun = document.querySelector<HTMLButtonElement>("#jlab-run")!;
const libraryPrev = document.querySelector<HTMLButtonElement>("#jlab-prev")!;
const libraryNext = document.querySelector<HTMLButtonElement>("#jlab-next")!;
const libraryInfo = document.querySelector<HTMLElement>("#jlab-info")!;
const shortResolution = document.querySelector<HTMLSelectElement>("#short-resolution")!;
const shortOrientation = document.querySelector<HTMLSelectElement>("#short-orientation")!;
const shortCamera = document.querySelector<HTMLSelectElement>("#short-camera")!;
const shortDuration = document.querySelector<HTMLSelectElement>("#short-duration")!;
const exportShortBtn = document.querySelector<HTMLButtonElement>("#export-short")!;

/** Storage for the catalogue export's own pickers, so a reload keeps the setup. */
const shortStorageKeys = {
  resolution: "juggling.shortResolution",
  orientation: "juggling.shortOrientation",
  camera: "juggling.shortCamera",
  duration: "juggling.shortDuration",
} as const;
const jlabPatternStorageKey = "juggling.jlabPattern";

/**
 * Remembers a picker's value across reloads: the saved value is taken when it is still one of
 * the picker's own options, and every later change is written back.
 */
function rememberSelect(element: HTMLSelectElement, key: string): void {
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && [...element.options].some(option => option.value === saved)) {
      element.value = saved;
    }
  } catch {
    // Keep the markup's own default when browser storage is unavailable.
  }
  element.addEventListener("change", () => {
    try {
      localStorage.setItem(key, element.value);
    } catch {
      // Selection still works when storage is blocked.
    }
  });
}
rememberSelect(shortResolution, shortStorageKeys.resolution);
rememberSelect(shortOrientation, shortStorageKeys.orientation);
rememberSelect(shortCamera, shortStorageKeys.camera);
rememberSelect(shortDuration, shortStorageKeys.duration);

/**
 * Remembers a checkbox across reloads the same way a picker is remembered. Only a stored
 * "true"/"false" is taken, so the markup's own default stands if the stored text is anything
 * else that a browser or an older build might have left there.
 */
function rememberCheckbox(element: HTMLInputElement, key: string): void {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "true" || saved === "false") element.checked = saved === "true";
  } catch {
    // Keep the markup's own default when browser storage is unavailable.
  }
  element.addEventListener("change", () => {
    try {
      localStorage.setItem(key, String(element.checked));
    } catch {
      // The checkbox still works when storage is blocked.
    }
  });
}
const disabledBeforeImport = new Map<HTMLInputElement | HTMLSelectElement | HTMLButtonElement, boolean>();

function updateLibraryButtons(): void {
  libraryRun.disabled = !librarySelect.value;
  libraryPrev.disabled = neighbouringPattern(-1) === -1;
  libraryNext.disabled = neighbouringPattern(1) === -1;
}

/** The place in the list of the next pattern up or down, stepping over the headings; -1 if there is none. */
function neighbouringPattern(step: 1 | -1): number {
  if (librarySelect.selectedIndex === -1) return -1;
  let index = librarySelect.selectedIndex + step;
  while (librarySelect.options[index]?.disabled) index += step;
  return librarySelect.options[index] ? index : -1;
}

function updateImportedControlVisibility(imported: boolean): void {
  for (const element of document.querySelectorAll<HTMLElement>("[data-procedural-control]")) {
    element.hidden = imported;
  }
  // The export section offers the routine export for a procedural pattern and the
  // catalogue export for an imported one, so only the one that applies is shown.
  for (const element of document.querySelectorAll<HTMLElement>("[data-imported-control]")) {
    element.hidden = !imported;
  }
  // A catalogue video export is a pattern's, so its controls wait for one to load.
  shortResolution.disabled = !imported;
  shortOrientation.disabled = !imported;
  shortCamera.disabled = !imported;
  shortDuration.disabled = !imported;
  exportShortBtn.disabled = !imported;
  document.querySelector<HTMLElement>("#imported-prop-summary")!.hidden = !imported;
}

function leaveImportedPlayback(): void {
  activeLibraryEntry = undefined;
  activeLibraryClip = undefined;
  updateImportedControlVisibility(false);
  updatePropLanguage();
  for (const [element, disabled] of disabledBeforeImport) element.disabled = disabled;
  disabledBeforeImport.clear();
  document.querySelector("#time-label")!.textContent = "Beat";
  showLabelsLegend();
  document.querySelector<HTMLElement>("#catch-count-overlay")!.hidden = false;
}

/** Patterns made for this app rather than taken from Juggling Lab: listed last, under a separator. */

/** Collections in alphabetical order, with the app's own one after all of Juggling Lab's. */
function compareCollections(a: string, b: string): number {
  return Number(a === OWN_COLLECTION) - Number(b === OWN_COLLECTION) || a.localeCompare(b);
}

function filterLibrary(): void {
  const query = librarySearch.value.toLocaleLowerCase().trim();
  const collection = libraryCollection.value;
  const matches = catalogue?.entries.filter(e => {
    if (collection && e.collection !== collection) return false;
    return `${e.name} ${e.collection} ${e.basePattern ?? ""}`.toLocaleLowerCase().includes(query);
  }) ?? [];

  matches.sort((a, b) => {
    const c = compareCollections(a.collection, b.collection);
    if (c !== 0) return c;
    const group = a.collection === OWN_COLLECTION ? ownPatternGroup(a.name) - ownPatternGroup(b.name) : 0;
    return group || a.name.localeCompare(b.name);
  });

  const previous = librarySelect.value;
  let heading = -1;
  librarySelect.replaceChildren(...matches.flatMap(entry => {
    const option = new Option(`${entry.name} · ${entry.collection}`, entry.id);
    option.disabled = entry.status !== "ready";
    const group = entry.collection === OWN_COLLECTION ? ownPatternGroup(entry.name) : -1;
    if (group === heading) return [option];
    heading = group;
    const divider = new Option(`- - - ${OWN_PATTERN_HEADINGS[group]} - - -`, "");
    divider.className = "separator";
    divider.disabled = true;
    return [divider, option];
  }));
  if (matches.some(e => e.id === previous)) librarySelect.value = previous;
  else if (matches.length) librarySelect.value = matches.find(e => e.status === "ready")?.id ?? "";
  updateLibraryButtons();
  libraryInfo.textContent = `${matches.length} of ${catalogue?.entries.length ?? 0} patterns`;
}

async function runLibraryPattern(id: string): Promise<void> {
  const entry = catalogue?.entries.find(e => e.id === id);
  if (!entry || entry.status !== "ready") { libraryInfo.textContent = entry?.error ?? "Pattern not found in the catalogue."; return; }
  const request = ++libraryRequest;
  libraryInfo.textContent = `Loading ${entry.name}…`;
  try {
    const clip = await loadImportedClip(id);
    if (request !== libraryRequest) return;
    setRoutineCompetence(undefined);
    setRoutineLocation(undefined);
    routinePlayToken += 1;
    releaseScriptCamera();
    liveScriptCuts = undefined;
    jugglingMusic.stop();
    if (activeRoutineLines) {
      activeRoutineLines = undefined;
      syncRoutinePause();
      activeRoutineActs = undefined;
      activeRoutineEndBeat = undefined;
      activeRoutineScript = undefined;
      routineTimelineContainer.style.display = "none";
      clearRoutineHighlight();
      clearTrickOverlay();
    }
    renderer.setImportedClip(clip, entry.bounce);
    activeLibraryEntry = entry; activeLibraryClip = clip; schedule = undefined; currentPattern = undefined; activeRoutine = undefined;
    updateImportedControlVisibility(true);
    const types = [...new Set(clip.props.map(prop => prop.type))];
    const sourcePropNames: Record<string, string> = { ball: "Balls", ring: "Rings", square: "Squares", image: "Image props" };
    const sourcePropLabel = types.length === 1 ? sourcePropNames[types[0]] ?? "Props" : "Mixed props";
    document.querySelector("#imported-prop-summary")!.textContent = sourcePropLabel;
    propCountLabel.textContent = types.length === 1 ? sourcePropLabel : "Props";
    interactiveState = "inactive";
    interactiveTransport.style.display = "none"; playPause.style.display = "inline-block"; restart.style.display = "inline-block";
    routinePhase.hidden = false; routinePhase.textContent = `${entry.name} · ${clip.jugglers.length} performer${clip.jugglers.length === 1 ? "" : "s"}`;
    clearTrickOverlay();
    for (const selector of ["#tempo", "#skill-level", "#prop-type", "#prop-color", "#throw-style", "#movement", "#run-turn", "#turn-preset", "#routine-cycles", "#pattern-width", "#release-width", "#catch-width", "#pattern-scale", "#crossing-spacing", "#dwell-adjustment", "#save-tempo", "#reset-settings", "#export-tempos", "#import-tempos-btn", "#import-tempos"]) {
      const element = document.querySelector<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(selector)!;
      if (!disabledBeforeImport.has(element)) disabledBeforeImport.set(element, element.disabled);
      element.disabled = true;
    }
    clock.reset(); clock.tempo = 60; previousAudioBeat = 0; setPlaybackState(true);
    tempoOutput.value = "set by the pattern";
    document.querySelector("#time-label")!.textContent = "Seconds";
    showLabelsLegend();
    document.querySelector<HTMLElement>("#catch-count-overlay")!.hidden = true;
    ballCount.textContent = String(clip.props.length); periodOutput.textContent = `${clip.duration.toFixed(2)} s`;
    const own = entry.collection === OWN_COLLECTION;
    message.textContent = `${entry.name} · ${own ? entry.collection : "Juggling Lab pattern"}`;
    document.querySelector("#catalogue-note")!.textContent =
      `${own ? "Catalogue pattern" : "Juggling Lab catalogue pattern"}: turns and throw styles aren't available.`;
    message.className = "message";
    libraryInfo.textContent = `${entry.sourceFile} · ${clip.duration.toFixed(2)} second loop`;
    librarySelect.value = id;
    scheduleAddressSync();
    cameraButtons.find(b => b.dataset.camera === "front")?.click();
  } catch (error) {
    if (request === libraryRequest) libraryInfo.textContent = error instanceof Error ? error.message : "Unable to load pattern.";
  }
}

libraryCollection.addEventListener("change", () => {
  try {
    localStorage.setItem(jlabCollectionStorageKey, libraryCollection.value);
  } catch {
    // Ignore error
  }
  filterLibrary();
});
librarySearch.addEventListener("input", filterLibrary);
librarySelect.addEventListener("change", () => {
  updateLibraryButtons();
  try {
    localStorage.setItem(jlabPatternStorageKey, librarySelect.value);
  } catch {
    // Selection still works when storage is blocked.
  }
});
librarySelect.addEventListener("dblclick", () => { void runLibraryPattern(librarySelect.value); });
libraryPrev.addEventListener("click", () => {
  const index = neighbouringPattern(-1);
  if (index !== -1) {
    librarySelect.selectedIndex = index;
    updateLibraryButtons();
    librarySelect.dispatchEvent(new Event("change"));
    void runLibraryPattern(librarySelect.value);
  }
});
libraryNext.addEventListener("click", () => {
  const index = neighbouringPattern(1);
  if (index !== -1) {
    librarySelect.selectedIndex = index;
    updateLibraryButtons();
    librarySelect.dispatchEvent(new Event("change"));
    void runLibraryPattern(librarySelect.value);
  }
});
libraryRun.addEventListener("click", () => {
  const id = librarySelect.value;
  void runLibraryPattern(id).then(() => { if (activeLibraryEntry?.id === id) hideSidebarToWatch(); });
});
void fetch(`${import.meta.env.BASE_URL}jugglinglab/catalogue.json`).then(async response => {
  if (!response.ok) throw new Error(`Catalogue download failed (${response.status}).`);
  catalogue = await response.json() as ImportedCatalogue;
  addNestedPatterns(catalogue);

  const collections = [...new Set(catalogue.entries.map(e => e.collection))].sort(compareCollections);
  for (const collection of collections) {
    if (collection === OWN_COLLECTION) {
      // A row of dashes rather than an <hr>, which is too faint in dark mode.
      const separator = new Option("- ".repeat(20).trim(), "");
      separator.className = "separator";
      separator.disabled = true;
      libraryCollection.add(separator);
    }
    libraryCollection.add(new Option(collection, collection));
  }

  try {
    const savedCollection = localStorage.getItem(jlabCollectionStorageKey);
    if (savedCollection && collections.includes(savedCollection)) {
      libraryCollection.value = savedCollection;
    }
  } catch {
    // Ignore error
  }

  filterLibrary();
  // The pattern the picker was left on, remembered across reloads. A ?jlab= link wins over it,
  // because that is the pattern the app is about to run.
  // One that is not in the catalogue is still looked for, to say so.
  const linkedId = queryLibraryId && (patternFromLink(queryLibraryId, catalogue.entries)?.id ?? queryLibraryId);
  try {
    const available = [...librarySelect.options].map(option => option.value);
    const remembered = linkedId && available.includes(linkedId)
      ? linkedId
      : localStorage.getItem(jlabPatternStorageKey);
    if (remembered && available.includes(remembered)) librarySelect.value = remembered;
  } catch {
    // Selection still works when storage is blocked.
  }
  updateLibraryButtons();
  if (linkedId && libraryRequest === 1) {
    document.querySelector<HTMLDetailsElement>("#jlab-library")!.open = true;
    await runLibraryPattern(linkedId);
    // Loading the clip framed it from the front; the saved camera goes back on top.
    restoreSavedCamera();
  }
  cameraSaveHeld = false;
}).catch(error => {
  cameraSaveHeld = false;
  libraryInfo.textContent = String(error);
});
// --- Routines Logic ---
const routineSelect = document.querySelector<HTMLSelectElement>("#routine-select")!;
const routineEditor = document.querySelector<HTMLTextAreaElement>("#routine-editor")!;
const routineEdited = document.querySelector<HTMLElement>("#routine-edited")!;
const newRoutineBtn = document.querySelector<HTMLButtonElement>("#new-routine")!;
const routinePrevBtn = document.querySelector<HTMLButtonElement>("#routine-prev")!;
const routineNextBtn = document.querySelector<HTMLButtonElement>("#routine-next")!;
const saveRoutineBtn = document.querySelector<HTMLButtonElement>("#save-routine")!;
const saveAsRoutineBtn = document.querySelector<HTMLButtonElement>("#save-as-routine")!;
const renameRoutineBtn = document.querySelector<HTMLButtonElement>("#rename-routine")!;
const trickListToggle = document.querySelector<HTMLInputElement>("#trick-list-toggle")!;
const deleteRoutineBtn = document.querySelector<HTMLButtonElement>("#delete-routine")!;
const exportRoutinesBtn = document.querySelector<HTMLButtonElement>("#export-routines")!;
const importRoutinesBtn = document.querySelector<HTMLButtonElement>("#import-routines-btn")!;
const importRoutinesInput = document.querySelector<HTMLInputElement>("#import-routines")!;
const playRoutineBtn = document.querySelector<HTMLButtonElement>("#play-routine")!;
const routineTimeline = document.querySelector<HTMLInputElement>("#routine-timeline")!;
const routineTimelineContainer = document.querySelector<HTMLDivElement>("#routine-timeline-container")!;
const routineLength = document.querySelector<HTMLElement>("#routine-length")!;
const exportVideoBtn = document.querySelector<HTMLButtonElement>("#export-video")!;
const exportResolution = document.querySelector<HTMLSelectElement>("#export-resolution")!;
const exportOrientation = document.querySelector<HTMLSelectElement>("#export-orientation")!;
const exportCamera = document.querySelector<HTMLSelectElement>("#export-camera")!;
const useScriptCamerasRow = document.querySelector<HTMLLabelElement>("#export-use-script-cameras-row")!;
const useScriptCamerasToggle = document.querySelector<HTMLInputElement>("#export-use-script-cameras")!;
const useScriptCamerasLabel = document.querySelector<HTMLSpanElement>("#export-use-script-cameras-label")!;
const burnInToggle = document.querySelector<HTMLInputElement>("#burn-in-tricks")!;
// The routine export's own pickers are remembered too, so a video setup survives a reload
// whichever of the two exports it was set up for.
rememberSelect(exportResolution, "juggling.exportResolution");
/** The end of an export's message: which encoder wrote the file. */
function encoderNote(hardware: boolean): string {
  return ` - ${hardware ? "graphics-card encoder" : "browser's own encoder"}`;
}
rememberSelect(exportOrientation, "juggling.exportOrientation");
try {
  if (localStorage.getItem("juggling.exportCamera") === "auto-v2") {
    localStorage.setItem("juggling.exportCamera", "auto");
  }
} catch { /* ignore storage errors */ }
rememberSelect(exportCamera, "juggling.exportCamera");
// Picking a camera explicitly in the export dropdown overrides the script's cameras for the export.
exportCamera.addEventListener("change", () => {
  useScriptCamerasToggle.checked = false;
});
rememberCheckbox(burnInToggle, "juggling.burnInTricks");
const exportLabelsToggle = document.querySelector<HTMLInputElement>("#export-labels")!;
rememberCheckbox(exportLabelsToggle, "juggling.exportLabels");
const exportPathsToggle = document.querySelector<HTMLInputElement>("#export-paths")!;
rememberCheckbox(exportPathsToggle, "juggling.exportPaths");
// The place the routine is filmed in, remembered like the other display choices. The
// renderer is given it before the first frame, so a reload starts in the same location.
const locationSelect = document.querySelector<HTMLSelectElement>("#location")!;
rememberSelect(locationSelect, "juggling.location");
if (isLocation(locationSelect.value)) {
  renderer.setLocation(locationSelect.value);
  syncStageLocation(locationSelect.value);
}
locationSelect.addEventListener("change", () => {
  locationBeforeRoutine = undefined;
  if (isLocation(locationSelect.value)) {
    setStageLocation(locationSelect.value);
  }
});
// The conference room's audience, remembered too; the renderer was built with it.
const crowdDensitySelect = document.querySelector<HTMLSelectElement>("#crowd-density")!;
rememberSelect(crowdDensitySelect, "juggling.crowdDensity");
crowdDensitySelect.addEventListener("change", () => {
  if (isCrowdDensity(crowdDensitySelect.value)) renderer.setCrowdDensity(crowdDensitySelect.value);
});
const fullShadowsToggle = document.querySelector<HTMLInputElement>("#full-shadows")!;
rememberCheckbox(fullShadowsToggle, "juggling.fullShadows");
renderer.setFullResolutionShadows(fullShadowsToggle.checked);
fullShadowsToggle.addEventListener("change", () => renderer.setFullResolutionShadows(fullShadowsToggle.checked));

const secondViewSelect = document.querySelector<HTMLSelectElement>("#second-view")!;
const stageSecond = document.querySelector<HTMLDivElement>("#stage-second")!;
const exportOverlay = document.querySelector<HTMLDivElement>("#export-overlay")!;
const exportProgressFill = document.querySelector<HTMLDivElement>("#export-progress-fill")!;
const exportStatus = document.querySelector<HTMLParagraphElement>("#export-status")!;
const exportVideoPercent = document.querySelector<HTMLSpanElement>("#export-video-percent")!;
const exportAudioRow = document.querySelector<HTMLDivElement>("#export-audio")!;
const exportAudioFill = document.querySelector<HTMLDivElement>("#export-audio-fill")!;
const exportAudioPercent = document.querySelector<HTMLSpanElement>("#export-audio-percent")!;
const exportSoundsRow = document.querySelector<HTMLDivElement>("#export-sounds")!;
const exportSoundsFill = document.querySelector<HTMLDivElement>("#export-sounds-fill")!;
const exportSoundsPercent = document.querySelector<HTMLSpanElement>("#export-sounds-percent")!;
const exportCancelBtn = document.querySelector<HTMLButtonElement>("#export-cancel")!;
/** True while a deterministic export owns the render loop. */
let exporting = false;

/**
 * The camera is saved as it changes and put back when the page loads, so a reload (a code
 * change, say) comes back to the view that was on the stage instead of the front view. It
 * keeps the view, the side the side view is on and the POV's zoom; the exact position and aim
 * only when the viewer had moved the camera themselves, so a camera left to frame itself still
 * frames each new pattern or routine line.
 */
const CAMERA_STORAGE_KEY = "juggling.camera";
type SavedCamera = {
  view: CameraView;
  sideFlipped: boolean;
  threeQuarterFlipped?: boolean;
  /** Orbit and Orbit 2, each turning the opposite way from usual. */
  orbitReversed?: [boolean, boolean];
  povFov?: number;
  aimed: boolean;
  position?: [number, number, number];
  target?: [number, number, number];
};
const SAVABLE_VIEWS: readonly CameraView[] = [
  "front", "back", "side", "three-quarter", "wide", "orbit", "orbit-2", "first-person", "drone",
];
let lastSavedCamera = "";
let nextCameraSaveAt = 0;
/**
 * The camera the page was last left on, read once as the page loads: the save loop below
 * overwrites the stored one as soon as it runs, and a catalogue clip opened from a link is
 * still loading then, with the front view on the stage in the meantime.
 */
const startupCamera = readStoredCamera();
/** Saving waits for that clip's own restore, so the front view is not saved over the camera first. */
let cameraSaveHeld = queryLibraryId !== null;

function readStoredCamera(): SavedCamera | undefined {
  try {
    const raw = localStorage.getItem(CAMERA_STORAGE_KEY);
    return raw ? JSON.parse(raw) as SavedCamera : undefined;
  } catch {
    return undefined;
  }
}

function currentCameraState(): SavedCamera {
  const view = renderer.getCameraView();
  const aimed = renderer.isCameraAimed() && renderer.isStaticCameraView(view);
  const frame = aimed ? renderer.captureViewFrame() : undefined;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    view,
    sideFlipped: renderer.isSideFlipped(),
    threeQuarterFlipped: renderer.isThreeQuarterFlipped(),
    orbitReversed: [renderer.isOrbitReversed("orbit"), renderer.isOrbitReversed("orbit-2")],
    povFov: renderer.getPovFov(),
    aimed,
    position: frame ? [round(frame.position.x), round(frame.position.y), round(frame.position.z)] : undefined,
    target: frame ? [round(frame.target.x), round(frame.target.y), round(frame.target.z)] : undefined,
  };
}

/** Writes the camera to storage when it has changed, at most a few times a second. */
function saveCameraNow(now: number): void {
  // Held for a linked clip's load, but not for ever if that load never finishes.
  if (cameraSaveHeld && now < 20000) return;
  if (now < nextCameraSaveAt) return;
  nextCameraSaveAt = now + 300;
  const state = JSON.stringify(currentCameraState());
  if (state === lastSavedCamera) return;
  lastSavedCamera = state;
  try {
    localStorage.setItem(CAMERA_STORAGE_KEY, state);
  } catch {
    // The camera still works when storage is blocked; it just is not remembered.
  }
}

function restoreSavedCamera(): void {
  const saved = startupCamera;
  if (!saved || !SAVABLE_VIEWS.includes(saved.view)) return;
  renderer.setSideFlipped(saved.sideFlipped === true);
  renderer.setThreeQuarterFlipped(saved.threeQuarterFlipped === true);
  renderer.setOrbitReversed("orbit", saved.orbitReversed?.[0] === true);
  renderer.setOrbitReversed("orbit-2", saved.orbitReversed?.[1] === true);
  applyCameraView(saved.view);
  if (saved.view === "first-person" && typeof saved.povFov === "number") renderer.setPovFov(saved.povFov);
  if (saved.aimed && saved.position && saved.target && renderer.isStaticCameraView(saved.view)) {
    renderer.applyViewFrame({
      position: new Vector3(...saved.position),
      target: new Vector3(...saved.target),
    }, true);
  }
  lastSavedCamera = JSON.stringify(currentCameraState());
}
/**
 * Set by the Cancel button: a pass stops at its next frame, finishes the same way any other
 * stop does, and writes no file.
 */
let exportCancelled = false;
let exportAbort: AbortController | undefined;

exportCancelBtn.addEventListener("click", () => {
  exportCancelled = true;
  exportAbort?.abort();
  exportCancelBtn.disabled = true;
  exportStatus.textContent = "Cancelling…";
});

/** The name the script box would be saved under, for Save and Rename. */
let routineName = "";
/** What the name dialog does with the name it is given: rename a routine, or store one. */
let nameDialogAction: ((name: string) => void) | undefined;

const renameOverlay = document.querySelector<HTMLDivElement>("#rename-overlay")!;
const renameTitle = document.querySelector<HTMLHeadingElement>("#rename-title")!;
const renameInput = document.querySelector<HTMLInputElement>("#rename-input")!;
const renameConfirmBtn = document.querySelector<HTMLButtonElement>("#rename-confirm")!;
const renameCancelBtn = document.querySelector<HTMLButtonElement>("#rename-cancel")!;

/** The confirm button is only usable once there is a name to confirm. */
function refreshNameDialogConfirm(): void {
  renameConfirmBtn.disabled = renameInput.value.trim().length === 0;
}

/**
 * Opens the dialog that writes a routine's name. The panel has no name box any more, so
 * this is the only place a name is typed: it renames the selected routine, and it names
 * a new one before Save stores it.
 */
function openNameDialog(title: string, confirmLabel: string, value: string, action: (name: string) => void): void {
  renameTitle.textContent = title;
  renameConfirmBtn.textContent = confirmLabel;
  renameInput.value = value;
  nameDialogAction = action;
  refreshNameDialogConfirm();
  renameOverlay.classList.add("is-active");
  renameInput.focus();
  renameInput.select();
}

function closeNameDialog(): void {
  renameOverlay.classList.remove("is-active");
  nameDialogAction = undefined;
}

// Android back gesture closes open dialogs, drawers, or the mobile sidebar before exiting.
(window as Window & { __handleBackPress?: () => boolean }).__handleBackPress = (): boolean => {
  if (aboutDialog.open) {
    aboutDialog.close();
    return true;
  }
  if (renameOverlay.classList.contains("is-active")) {
    closeNameDialog();
    return true;
  }
  if (!scriptWindow.hidden) {
    setScriptWindowOpen(false);
    return true;
  }
  if (helpDock.classList.contains("open")) {
    setHelpOpen(false);
    return true;
  }
  if (cameraBarOpen && !cameraBarPinned) {
    setCameraBarOpen(false);
    return true;
  }
  if (locationBarOpen) {
    setLocationBarOpen(false);
    return true;
  }
  if (isMenuOpen && sidebarCoversStage.matches) {
    isMenuOpen = false;
    updateMenuDOM();
    wakeMenuToggle();
    return true;
  }
  return false;
};

renameCancelBtn.addEventListener("click", closeNameDialog);

// A click on the backdrop, away from the card, cancels the way the eye expects.
renameOverlay.addEventListener("click", (event) => {
  if (event.target === renameOverlay) closeNameDialog();
});

renameInput.addEventListener("input", refreshNameDialogConfirm);
renameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    renameConfirmBtn.click();
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeNameDialog();
  }
});

renameConfirmBtn.addEventListener("click", () => {
  const action = nameDialogAction;
  const name = renameInput.value.trim();
  if (!name || !action) return;
  closeNameDialog();
  action(name);
});

/**
 * Moves routine playback to a beat, whether the timeline is scrubbed or a line is
 * clicked. The sound plays the catches between two beats, so a jump has to start
 * the page at the new beat: otherwise every throw that was skipped is sounded at
 * once, which is the burst of noise a scrub used to make.
 */
function seekRoutine(target: number): void {
  jugglingMusic.stop();
  // A reset also zeroes the beat, so the beat is set after it.
  if (!clock.playing) clock.reset();
  clock.beat = target;
  // The line it lands on takes its own tempo again, and so do its throws.
  lastHighlightedLine = -1;
  renderer.dropTempoPlan();
  routineTimeline.value = target.toString();
  previousAudioBeat = target;
}

/**
 * The whole routine as m:ss.t, for the scrubber's readout. A routine gives every line its
 * own tempo, so its length is the sum of the lines' own seconds, not the total beats over
 * one tempo: the same walk the export uses to place a frame and an impact. The trailing
 * `stop` region runs past the routine's last beat, so it is clamped or the sum never ends.
 */
function routineLengthLabel(
  regions: readonly { startBeat: number; endBeat: number; tempo: number }[],
  totalBeats: number,
): string {
  const seconds = regions.reduce(
    (sum, region) => sum + Math.max(0, Math.min(region.endBeat, totalBeats) - region.startBeat) * 60 / region.tempo,
    0,
  );
  const whole = Math.floor(seconds);
  const tenths = Math.floor((seconds - whole) * 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}.${tenths}`;
}

const ROUTINES_SELECTED_KEY = "juggling.routines.selected";
const ROUTINE_DRAFT_KEY = "juggling.routineDraft";
/** Where older versions tracked which shipped routines they had copied into storage. */
const ROUTINES_BUILTIN_KEY = "juggling.routines.builtins";

/** The routines the user saved in this browser. The shipped ones are never stored here. */
const routineStore = new RoutineStore(() => localStorage);
/** Object counts the compiler's builds reported, keyed by script, for the picker's
 * sections. A settings change rebuilds a routine but does not clear this, so a count
 * that is once known stays known. */
const routineBallCounts = new Map<string, number>();
/** The read-only routines shipped in public/routines.json, keyed by name. A saved routine
 * never shares a name with one, so a name alone says which one the picker means. */
let builtinRoutines: Record<string, SavedRoutine> = {};

/** The routine a picker name stands for, saved or built-in. */
function findRoutine(name: string): SavedRoutine | undefined {
  return routineStore.routines[name] ?? builtinRoutines[name];
}

/** Every routine name in use, so a new name for a saved routine can avoid them all. */
function allRoutineNames(): string[] {
  return [...Object.keys(routineStore.routines), ...Object.keys(builtinRoutines)];
}
/** The picker's markup as last written, so a warm-up that changes nothing does not
 * rebuild a dropdown the user may have open. */
let routineDropdownMarkup = "";
const routineHighlighter = document.querySelector<HTMLDivElement>("#routine-highlighter")!;
const routineAutocomplete = document.querySelector<HTMLDivElement>("#routine-autocomplete")!;
const scriptWindow = document.querySelector<HTMLDivElement>("#script-window")!;
const scriptWindowHead = document.querySelector<HTMLDivElement>("#script-window-head")!;
const scriptPanel = document.querySelector<HTMLDivElement>("#script-panel")!;

/** Puts the window's top left corner at a place, keeping its title bar within reach. */
function placeScriptWindow(left: number, top: number): void {
  const reach = 80;
  scriptWindow.style.left = `${Math.min(Math.max(left, reach - scriptWindow.offsetWidth), innerWidth - reach)}px`;
  scriptWindow.style.top = `${Math.min(Math.max(top, 0), innerHeight - scriptWindowHead.offsetHeight)}px`;
}

/**
 * Moves the script box itself into a floating window, or back to the sidebar, so there is
 * only ever one script. The window opens in the middle, then wherever it was left.
 */
function setScriptWindowOpen(open: boolean): void {
  if (open !== scriptWindow.hidden) return;
  hideRoutineAutocomplete();
  scriptWindow.hidden = !open;
  document.querySelector(open ? "#script-window-body" : "#script-home")!.append(scriptPanel);
  autoSizeRoutineEditor();
  if (open) {
    const placed = scriptWindow.style.left !== "";
    placeScriptWindow(
      placed ? scriptWindow.offsetLeft : (innerWidth - scriptWindow.offsetWidth) / 2,
      placed ? scriptWindow.offsetTop : (innerHeight - scriptWindow.offsetHeight) / 2,
    );
    routineEditor.focus();
  }
  renderRoutineOverlay(lastHighlightedLine);
}

document.querySelector("#script-pop-out")!.addEventListener("click", () => setScriptWindowOpen(true));
document.querySelector("#script-window-close")!.addEventListener("click", () => setScriptWindowOpen(false));
document.querySelector("#script-window-play")!.addEventListener("click", () => playRoutineBtn.click());
window.addEventListener("resize", () => {
  if (!scriptWindow.hidden) placeScriptWindow(scriptWindow.offsetLeft, scriptWindow.offsetTop);
});
scriptWindowHead.addEventListener("pointerdown", event => {
  if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
  event.preventDefault();
  scriptWindowHead.setPointerCapture(event.pointerId);
  const grabX = event.clientX - scriptWindow.offsetLeft;
  const grabY = event.clientY - scriptWindow.offsetTop;
  const move = (at: PointerEvent) => placeScriptWindow(at.clientX - grabX, at.clientY - grabY);
  scriptWindowHead.addEventListener("pointermove", move);
  scriptWindowHead.addEventListener("lostpointercapture", () => scriptWindowHead.removeEventListener("pointermove", move), { once: true });
});
let autocompleteState: { result: AutocompleteResult; activeIndex: number } | undefined;

function hideRoutineAutocomplete(): void {
  autocompleteState = undefined;
  routineAutocomplete.hidden = true;
  routineAutocomplete.innerHTML = "";
}

function renderRoutineAutocomplete(): void {
  if (!autocompleteState) {
    routineAutocomplete.hidden = true;
    return;
  }
  const { result, activeIndex } = autocompleteState;
  routineAutocomplete.innerHTML = "";
  result.items.forEach((item, index) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = index === activeIndex ? "routine-ac-item active" : "routine-ac-item";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(index === activeIndex));
    const label = document.createElement("span");
    label.className = "routine-ac-label";
    label.textContent = item.label;
    const hint = document.createElement("span");
    hint.className = "routine-ac-hint";
    hint.textContent = item.items ? `${item.hint} ›` : item.hint;
    option.append(label, hint);
    option.addEventListener("mousedown", event => {
      event.preventDefault();
      acceptRoutineAutocomplete(index);
    });
    routineAutocomplete.append(option);
  });
  const lineIndex = routineEditor.value.slice(0, routineEditor.selectionStart).split("\n").length - 1;
  const lineHeight = parseFloat(getComputedStyle(routineEditor).lineHeight) || 18;
  const padTop = parseFloat(getComputedStyle(routineEditor).paddingTop) || 8;
  const topPx = padTop + (lineIndex + 1) * lineHeight - routineEditor.scrollTop + 2;
  routineAutocomplete.style.top = `${Math.max(lineHeight, topPx)}px`;
  routineAutocomplete.hidden = false;
  // The script window cuts off what hangs below it, so there the list goes above the line
  // when it does not fit under it.
  if (!scriptWindow.hidden) {
    const height = routineAutocomplete.offsetHeight;
    const overhang = routineAutocomplete.getBoundingClientRect().bottom - scriptWindow.getBoundingClientRect().bottom;
    if (overhang > 0) {
      routineAutocomplete.style.top = `${Math.max(0, Math.min(topPx - overhang - 4, topPx - lineHeight - height - 4))}px`;
    }
  }
  // Keep the chosen row in sight in a list longer than the box.
  const chosen = routineAutocomplete.children[activeIndex] as HTMLElement | undefined;
  if (!chosen) routineAutocomplete.scrollTop = 0;
  else if (chosen.offsetTop + chosen.offsetHeight > routineAutocomplete.clientHeight) {
    routineAutocomplete.scrollTop = chosen.offsetTop + chosen.offsetHeight - routineAutocomplete.clientHeight;
  }
}

function showRoutineAutocomplete(result: AutocompleteResult | undefined): void {
  if (!result || result.items.length === 0) {
    hideRoutineAutocomplete();
    return;
  }
  autocompleteState = { result, activeIndex: result.passive ? -1 : 0 };
  renderRoutineAutocomplete();
}

function updateRoutineAutocomplete(): void {
  if (document.activeElement !== routineEditor || routineEditor.selectionStart !== routineEditor.selectionEnd) {
    hideRoutineAutocomplete();
    return;
  }
  showRoutineAutocomplete(routineAutocompleteSuggestions(routineEditor.value, routineEditor.selectionStart));
}

function acceptRoutineAutocomplete(index: number): void {
  if (!autocompleteState) return;
  const item = autocompleteState.result.items[index];
  if (!item) return;
  if (item.items) {
    showRoutineAutocomplete({ ...autocompleteState.result, items: item.items, passive: undefined });
    return;
  }
  const applied = applyRoutineAutocomplete(routineEditor.value, autocompleteState.result, item);
  routineEditor.value = applied.text;
  routineEditor.selectionStart = applied.cursor;
  routineEditor.selectionEnd = applied.cursor;
  routineEditor.dispatchEvent(new Event("input"));
  // Accepting `camera ` goes straight on to the camera list; a finished word is finished.
  if (item.insert.endsWith(" ")) updateRoutineAutocomplete();
  else hideRoutineAutocomplete();
}

routineEditor.addEventListener("keydown", event => {
  if (!autocompleteState || routineAutocomplete.hidden) return;
  const count = autocompleteState.result.items.length;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    autocompleteState.activeIndex = (autocompleteState.activeIndex + 1) % count;
    renderRoutineAutocomplete();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    autocompleteState.activeIndex = autocompleteState.activeIndex <= 0 ? count - 1 : autocompleteState.activeIndex - 1;
    renderRoutineAutocomplete();
  } else if (event.key === "Tab" || event.key === "Enter") {
    // Nothing chosen in a list that opened by itself: the key does what it always does.
    if (autocompleteState.activeIndex < 0) return;
    event.preventDefault();
    acceptRoutineAutocomplete(autocompleteState.activeIndex);
  } else if (event.key === "Escape") {
    event.preventDefault();
    hideRoutineAutocomplete();
  }
});

routineEditor.addEventListener("blur", () => {
  hideRoutineAutocomplete();
  // The line being typed is only checked once it is left.
  renderRoutineOverlay(lastHighlightedLine);
});

/** The overlay colours: the line now playing, and a line the last build blamed. */
const PLAYING_LINE_BACKGROUND = "#2dbcf455";
const ERROR_LINE_BACKGROUND = "#ff596455";

/**
 * Whether the box still holds the script the stage's routine was built from. The line
 * numbers a routine reports only mean anything against that text, so anything drawn from
 * them has to check first: past an edit they would point at a different line.
 */
function boxHoldsStageScript(): boolean {
  return activeRoutineScript !== undefined && activeRoutineScript === routineEditor.value;
}

/** The line the pointer is over in the script box when clicking it would jump the stage, or -1. */
let hoveredRoutineLine = -1;

/** The first juggled line at or below `line` (before any `stop`), or -1 when nothing below is juggled. */
function targetTrickLine(lines: string[], line: number): number {
  const stopLine = lines.findIndex(entry => entry.trim().toLowerCase() === "stop");
  const end = stopLine === -1 ? lines.length : stopLine;
  for (let i = Math.max(0, line); i < end; i++) {
    if (isTrickLine(lines[i])) return i;
  }
  return -1;
}

/** Updates the hover band on the highlighter without rebuilding its markup. */
function setHoveredRoutineLine(line: number): void {
  if (hoveredRoutineLine === line) return;
  if (hoveredRoutineLine >= 0) routineHighlighter.children[hoveredRoutineLine]?.classList.remove("is-hovered");
  hoveredRoutineLine = line;
  if (hoveredRoutineLine >= 0) routineHighlighter.children[hoveredRoutineLine]?.classList.add("is-hovered");
}

/** The script line under a pointer coordinate inside the script box's text area, or -1. */
function routineLineAtPoint(clientX: number, clientY: number): number {
  const box = routineEditor.getBoundingClientRect();
  const left = box.left + routineEditor.clientLeft;
  const top = box.top + routineEditor.clientTop;
  if (
    clientX < left || clientX >= left + routineEditor.clientWidth ||
    clientY < top || clientY >= top + routineEditor.clientHeight
  ) return -1;
  const first = routineHighlighter.firstElementChild as HTMLElement | null;
  if (!first) return -1;
  const firstBox = first.getBoundingClientRect();
  if (firstBox.height <= 0 || clientY < firstBox.top) return -1;
  const index = Math.floor((clientY - firstBox.top) / firstBox.height);
  return index >= 0 && index < routineHighlighter.childElementCount ? index : -1;
}

/**
 * Draws the copy behind the script box. It mirrors the text so a line can carry a
 * background: the line now playing, and any line the last failed build blamed.
 */
function renderRoutineOverlay(playingLine: number): void {
  // The band marks the line the stage is on, and that line belongs to the script that
  // was built: an edited box would band whatever text now sits at that number, so the
  // band is dropped until the box holds the built script again.
  const matched = boxHoldsStageScript();
  const bandedLine = matched ? playingLine : -1;
  const lines = routineEditor.value.split("\n");
  const typingLine = document.activeElement === routineEditor
    ? routineEditor.value.slice(0, routineEditor.selectionStart).split("\n").length - 1
    : -1;
  const stopLine = lines.findIndex(line => line.trim().toLowerCase() === "stop");
  if (!matched || hoveredRoutineLine >= lines.length) hoveredRoutineLine = -1;
  routineHighlighter.innerHTML = lines.map((line, i) => {
    const background = routineErrorLines.includes(i)
      ? ERROR_LINE_BACKGROUND
      : i === bandedLine ? PLAYING_LINE_BACKGROUND : undefined;
    // Nothing below "stop" is read, so it is neither coloured nor checked.
    const read = stopLine === -1 || i <= stopLine;
    const wrong = read && i !== typingLine && isRoutineLineWrong(line, propCountAbove(lines, i));
    const cls = i === hoveredRoutineLine && background === undefined ? ' class="is-hovered"' : "";
    const style = background === undefined ? "" : ` style="background-color: ${background}; color: transparent; border-radius: 2px;"`;
    return `<div${cls}${style}>${routineLineMarkup(line, read, wrong) || " "}</div>`;
  }).join("");
  routineHighlighter.scrollTop = routineEditor.scrollTop;
  routineHighlighter.scrollLeft = routineEditor.scrollLeft;
}

/** Jumps the built routine on stage to `line` (switching acts if needed) and starts playing. */
async function playFromLine(line: number): Promise<void> {
  if (!boxHoldsStageScript() || !activeRoutineLines) return;
  const target = targetTrickLine(routineEditor.value.split("\n"), line);
  if (target === -1) return;
  if (activeRoutineActs && !activeRoutineLines.some(({ lineIndex }) => lineIndex === target)) {
    const { acts, fullScript } = activeRoutineActs;
    const index = acts.findIndex(act => act.lineMap.includes(target));
    if (index >= 0 && index !== activeRoutineActs.index) {
      activeRoutineActs.index = index;
      await playRoutineAct(acts[index], false, fullScript);
    }
  }
  const from = activeRoutineLines.find(({ lineIndex }) => lineIndex >= target);
  if (!from) return;
  seekRoutine(from.startBeat);
  if (!clock.playing) setPlaybackState(true);
}

/** One script line with its recognised words coloured, and the rest of a wrong line underlined. */
function routineLineMarkup(line: string, coloured: boolean, wrong: boolean): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const words = coloured ? routineWords(line) : [];
  let markup = "";
  let at = 0;
  let underlined = false;
  const plain = (text: string) => {
    if (!wrong || !/[a-z0-9]/i.test(text)) return escape(text);
    underlined = true;
    return `<span class="rw-wrong">${escape(text)}</span>`;
  };
  for (const word of words) {
    markup += plain(line.slice(at, word.start));
    markup += `<span class="rw rw-${word.kind}">${escape(line.slice(word.start, word.end))}</span>`;
    at = word.end;
  }
  markup += plain(line.slice(at));
  return wrong && !underlined ? `<span class="rw-wrong">${markup}</span>` : markup;
}

function highlightRoutineLine(lineIndex: number) {
  renderRoutineOverlay(lineIndex);
}

/** Drops every mark, the failed build's red lines included. */
function clearRoutineHighlight(): void {
  routineErrorLines = [];
  lastHighlightedLine = -1;
  renderRoutineOverlay(-1);
}

/**
 * Marks the line a failed build blamed with a red background, so a typo in the box
 * itself is as plain as the message below it. The message carries the line's text,
 * so it is matched back case- and space-insensitively; a repeat names its source
 * line, and two identical lines both light up.
 */
function showRoutineError(message: string): void {
  routineErrorLines = routineErrorLineIndices(routineEditor.value, message);
  // Nothing is playing when a build fails, so no line keeps the playing colour.
  lastHighlightedLine = -1;
  renderRoutineOverlay(-1);
  if (routineErrorLines.length > 0) {
    const lineHeight = parseFloat(getComputedStyle(routineEditor).lineHeight) || 18;
    const targetTop = Math.max(0, routineErrorLines[0] * lineHeight - routineEditor.clientHeight / 3);
    routineEditor.scrollTop = targetTop;
    routineHighlighter.scrollTop = targetTop;
  }
}

routineEditor.addEventListener("scroll", () => {
  routineHighlighter.scrollTop = routineEditor.scrollTop;
  routineHighlighter.scrollLeft = routineEditor.scrollLeft;
});

routineEditor.addEventListener("pointermove", event => {
  if (!boxHoldsStageScript() || !activeRoutineLines) {
    setHoveredRoutineLine(-1);
    return;
  }
  const line = routineLineAtPoint(event.clientX, event.clientY);
  const lines = routineEditor.value.split("\n");
  const clickable = line >= 0 && lines[line].trim().length > 0 && targetTrickLine(lines, line) !== -1;
  setHoveredRoutineLine(clickable ? line : -1);
});

routineEditor.addEventListener("pointerleave", () => setHoveredRoutineLine(-1));

/** Whether a point is on the inner part of a coloured word, rather than at its edge or past it. */
function isOnScriptWord(x: number, y: number): boolean {
  return [...routineHighlighter.querySelectorAll(".rw")].some(word => [...word.getClientRects()].some(box => {
    const edge = Math.min(5, box.width * 0.2);
    return x > box.left + edge && x < box.right - edge && y >= box.top && y <= box.bottom;
  }));
}

routineEditor.addEventListener("click", event => {
  // Dragging to select text should never jump the stage or open suggestions.
  if (routineEditor.selectionStart !== routineEditor.selectionEnd) return;
  if (boxHoldsStageScript() && activeRoutineLines) {
    const lineIndex = routineEditor.value.substring(0, routineEditor.selectionStart).split("\n").length - 1;
    void playFromLine(lineIndex);
  }
  // Clicking a word offers what else could go there, and an empty box offers everything. A click
  // beside a word is only placing the cursor.
  if (routineEditor.value.trim() !== "" && !isOnScriptWord(event.clientX, event.clientY)) {
    hideRoutineAutocomplete();
  } else {
    showRoutineAutocomplete(routineClickSuggestions(routineEditor.value, routineEditor.selectionStart));
  }
  renderRoutineOverlay(lastHighlightedLine);
});

const routineMessage = document.querySelector<HTMLDivElement>("#routine-message")!;

/**
 * A message about the routine script - a build error, the routine starting, what a script
 * button did - shown just above the script box rather than in the message box at the top of
 * the sidebar, which is out of sight while the script is being written.
 */
function showRoutineMessage(text: string, kind: "success" | "error" | "" = ""): void {
  routineMessage.textContent = text;
  routineMessage.className = kind === "" ? "message" : `message ${kind}`;
  routineMessage.hidden = false;
}

/** Puts a rewritten script in the box as if it had been typed, so it is saved and sized. */
function replaceRoutineScript(script: string): void {
  routineEditor.value = script;
  routineEditor.dispatchEvent(new Event("input"));
}

document.querySelector<HTMLButtonElement>("#routine-auto-camera")!.addEventListener("click", async event => {
  const button = event.currentTarget as HTMLButtonElement;
  const script = routineEditor.value;
  const existing = countCameras(script);
  if (existing > 0 && !confirm(
    `Replace ${existing === 1 ? "the camera" : `all ${existing} cameras`} in the routine with automatic camera changes?`,
  )) return;
  button.disabled = true;
  try {
    const filled = await autoCameraScript(
      script,
      text => routineCompiler.compile(text),
      currentProp(),
      locationBeforeRoutine ?? renderer.getLocation(),
    );
    replaceRoutineScript(filled);
    const added = countCameras(filled);
    if (added > 0) useScriptCamerasToggle.checked = true;
    showRoutineMessage(`Auto camera: ${added} camera ${added === 1 ? "line" : "lines"} written into the script.`, "success");
  } catch (error) {
    showRoutineMessage(`Auto camera can't read this script yet: ${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    button.disabled = false;
  }
});

/** The app's public address, for a link made inside the Android app, whose own opens nowhere else. */
const PUBLIC_ADDRESS = "https://jugglingstudio.com/";

/** Copies a link that opens the routine in the script box, saved or not. */
async function shareRoutine(): Promise<void> {
  const script = routineEditor.value.trim();
  if (script.length === 0) {
    showRoutineMessage("Write a routine first, then share it.", "error");
    return;
  }
  addressRoutineHash = sharedRoutineHash({
    script,
    prop: currentProp(),
    location: locationBeforeRoutine ?? renderer.getLocation(),
    skill: skillLevelFor(competenceBeforeRoutine ?? Number(competence.value)).level,
    movement: movement.value,
    spins: clubSpinSelect.value,
    view: renderer.getCameraView(),
  });
  const page = window.location.hostname === "appassets.androidplatform.net"
    ? PUBLIC_ADDRESS
    : `${window.location.origin}${window.location.pathname}`;
  // A built-in routine is on the site already, so its name is enough, unless a setting was changed.
  // Each one names its own location, so the one on the stage before it does not matter.
  const builtin = Object.values(builtinRoutines).find(routine => routine.script === script);
  const short = builtin !== undefined
    && sharedRoutineHash({ script, location: "lawn" }) === addressRoutineHash.replace(/&location=[^&]*/, "");
  const link = page + (short ? `?routine=${routineLinkName(builtin.name)}` : addressRoutineHash);
  scheduleAddressSync();
  try {
    await navigator.clipboard.writeText(link);
    showRoutineMessage("Link copied. Anyone who opens it gets this routine.", "success");
  } catch {
    // Copying is blocked here, so the link is offered to copy by hand.
    prompt("Copy this link to share the routine:", link);
  }
}

document.querySelector<HTMLButtonElement>("#routine-share")!.addEventListener("click", () => void shareRoutine());

/** Opens the Routine section at its script, for a routine link. Not on a phone, where the sidebar covers the stage. */
function showRoutineSection(): void {
  if (sidebarCoversStage.matches) return;
  const section = document.querySelector<HTMLDetailsElement>('details[data-section="routine"]')!;
  if (!section.open) {
    routineOpenedByLink = true;
    section.open = true;
  }
  routineEditor.scrollIntoView({ block: "center" });
}

/**
 * Plays a routine from a link. It is not saved, and the viewer's own draft stays stored until
 * they edit this one, so opening a link by itself loses nothing.
 */
function openSharedRoutine(shared: SharedRoutine | "damaged"): void {
  showRoutineSection();
  if (shared === "damaged") {
    showRoutineMessage("This link's routine could not be read. Part of the link may be missing.", "error");
    return;
  }
  leaveRoutinePlayback();
  applyLinkedProp(shared.prop ?? null);
  applyLinkedLocation(shared.location);
  // A setting the link leaves out was at its usual value when the link was made.
  showCompetence((SKILL_LEVELS.find(({ level }) => level === shared.skill) ?? skillLevelFor(95)).percent);
  if (setLinkedSelect("movement", shared.movement ?? "standing")) renderer.setMovement(movement.value as "standing" | MovementPath);
  if (setLinkedSelect("club-spin", shared.spins ?? "auto")) {
    setGlobalSpinOverride(clubSpinSelect.value === "auto" ? "auto" : Number(clubSpinSelect.value) as SpinOverride);
  }
  // Each line has a style of its own; the picker's would still tint the odd throw.
  setLinkedSelect("throw-style", "standard");
  // Where the script names cameras, it takes over from here at its first.
  applyCameraView((shared.view ?? "front") as CameraView);
  loadRoutineIntoEditor("", { script: shared.script, name: shared.name ?? "" });
  routineSelect.value = "";
  addressRoutineHash = sharedRoutineHash(shared);
  void playRoutine(shared.script).then(() => {
    if (routineMessage.classList.contains("success")) {
      showRoutineMessage(shared.name ? `Playing "${shared.name}" from the link.` : "Playing the routine from the link.", "success");
    }
  });
}

/** Plays a built-in routine from its short link, `?routine=7-club-world-tour`. */
function openBuiltinRoutine(linkName: string): void {
  const routine = Object.values(builtinRoutines).find(({ name }) => routineLinkName(name) === linkName);
  if (!routine) {
    showRoutineSection();
    showRoutineMessage("This link's routine is not on the site. It may have been renamed or removed.", "error");
    return;
  }
  openSharedRoutine({ script: routine.script, location: "lawn", name: routine.name });
  // It is the built-in one, not a copy, so the picker and the address both name it.
  loadRoutineIntoEditor(routine.name);
  addressRoutineHash = "";
}

// Pasting another routine's link over this page only changes the hash, which loads nothing by itself.
window.addEventListener("hashchange", () => {
  const shared = readSharedRoutine(window.location.hash);
  if (shared !== undefined) openSharedRoutine(shared);
});

document.querySelector<HTMLButtonElement>("#routine-smooth-cameras")!.addEventListener("click", () => {
  const toggled = toggleSmoothCameras(routineEditor.value);
  if (toggled === routineEditor.value) {
    showRoutineMessage("No camera in the script can move smoothly (orbit, pov and drone always cut).");
    return;
  }
  replaceRoutineScript(toggled);
  showRoutineMessage(/\bsmooth\b/i.test(toggled) ? "Every camera now moves smoothly." : "Every camera cuts again.", "success");
});

routineEditor.addEventListener("input", () => {
  // The link holds the script as it was shared, not as it is now.
  addressRoutineHash = "";
  scheduleAddressSync();
  // The stage is running the script the box held when it was built, so an edit here
  // stops playback at once rather than playing on against text that no longer matches
  // it. The routine, its place and the trick list stay as they are, so pressing Play
  // again picks the change up from the top.
  if (clock.playing) setPlaybackState(false);
  // The message would otherwise go on claiming a routine the box no longer holds: say
  // which build the stage is on, and what pressing Play Routine will do with this text.
  if (activeRoutineLines && !boxHoldsStageScript()) {
    showRoutineMessage("Script edited - the stage is still on the previous build. Play Routine runs this text from the top.");
  }
  // Editing is how an error gets fixed, so the red line goes as the script changes.
  routineErrorLines = [];
  renderRoutineOverlay(lastHighlightedLine);
  autoSizeRoutineEditor();
  rememberRoutineDraft();
  refreshRoutineEditedMarker();
  updateRoutineAutocomplete();
});

/**
 * Grow the script box to fit its contents. The line highlighter sits behind it at
 * the same size, so a scrollbar here would wrap the copy differently and slide the
 * highlighted line.
 */
function autoSizeRoutineEditor(): void {
  // The border sits outside the content box, so add it back or the box scrolls by
  // its width and the copy behind the textarea shifts a pixel.
  // In its own window the box fills the window, and scrolls.
  if (!scriptWindow.hidden) {
    routineEditor.style.height = "";
    return;
  }
  const border = routineEditor.offsetHeight - routineEditor.clientHeight;
  routineEditor.style.height = "auto";
  routineEditor.style.height = `${routineEditor.scrollHeight + border}px`;
}

/** Remembers the script box itself, so a reload keeps whatever was typed. */
function rememberRoutineDraft(): void {
  try {
    localStorage.setItem(
      ROUTINE_DRAFT_KEY,
      JSON.stringify({ script: routineEditor.value, name: routineName }),
    );
  } catch (e) {
    // Ignore storage errors
  }
}

/**
 * The last draft. Drafts written before the name was stored are the script alone,
 * so a plain string still reads.
 */
function readRoutineDraft(): { script: string; name: string } | undefined {
  try {
    const raw = localStorage.getItem(ROUTINE_DRAFT_KEY);
    if (raw === null) return undefined;
    if (!raw.startsWith("{")) return { script: raw, name: "" };
    const parsed = JSON.parse(raw) as Partial<{ script: string; name: string }>;
    return { script: parsed.script ?? "", name: parsed.name ?? "" };
  } catch (e) {
    return undefined;
  }
}

/** The saved or built-in routine the editor is working on, when it came from one. */
function selectedRoutine(): SavedRoutine | undefined {
  const name = routineSelect.value;
  return name ? findRoutine(name) : undefined;
}

/** Whether the box holds anything that is not in the saved copy. */
function routineIsEdited(): boolean {
  const saved = selectedRoutine();
  if (saved) {
    return routineEditor.value !== saved.script || routineName.trim() !== saved.name;
  }
  return routineEditor.value.trim().length > 0 || routineName.trim().length > 0;
}

/** Shows the * marker while the box holds edits the saved routine does not have. */
let lastScriptCameraCount = 0;

/**
 * Show the "Use script cameras" export option only while the routine actually has camera lines,
 * defaulting it on whenever camera lines appear.
 */
function updateExportScriptCamerasUI(): void {
  const count = countCameras(routineEditor.value);
  useScriptCamerasRow.hidden = count === 0;
  useScriptCamerasLabel.textContent = count === 1 ? "Use script camera (1)" : `Use script cameras (${count})`;
  if (count > 0 && lastScriptCameraCount === 0) {
    useScriptCamerasToggle.checked = true;
  }
  lastScriptCameraCount = count;
}

function refreshRoutineEditedMarker(): void {
  routineEdited.hidden = !routineIsEdited();
  // Every move of the picker's selection ends here, so Previous and Next follow it.
  updateRoutineStepButtons();
  updateExportScriptCamerasUI();
}

/** Previous and Next are off at the ends of the list, as the catalogue's are. */
function updateRoutineStepButtons(): void {
  const names = [...routineSelect.options].map(option => option.value).filter(name => name !== "");
  const index = names.indexOf(routineSelect.value);
  routinePrevBtn.disabled = names.length === 0 || index === 0;
  routineNextBtn.disabled = names.length === 0 || index === names.length - 1;
}

const trickOverlay = document.querySelector<HTMLDivElement>("#trick-overlay")!;
/** What the list currently shows, so it is only rebuilt when that changes. */
let lastTrickSignature: string | undefined;

/**
 * The routine in force as a trick list at a beat. The names come from the script the stage's
 * routine was built from rather than from the box: a line's number names a different line once
 * the box has been edited. The list's own rules live in core/routineTrickList, so an export's
 * frame walk can be tested against them.
 */
function routineTrickEntries(beat: number): TrickEntry[] {
  const lines = (activeRoutineScript ?? routineEditor.value).split("\n");
  // A turn ends at its resume beat rather than at the edge of its region: a routine
  // that finishes on turns hands the recovery throws to the last turn's region, which
  // otherwise runs to the end of the timeline.
  const turnResumes = new Map<number, number>();
  for (const move of schedule ? scheduledTurns(schedule) : []) {
    turnResumes.set(Math.round(move.launchStartBeat * 1000), move.resumeBeat);
  }
  return trickEntriesAt(beat, lines, activeRoutineLines ?? [], turnResumes);
}

/**
 * One trick as the list writes it: its name, and a repeated line's count as it climbs. Shared
 * by the stage's own list and by the burn-in, so both read the same.
 */
function trickLabel(entry: TrickEntry): string {
  return entry.repeats ? `${entry.name} x${entry.played}` : entry.name;
}

/**
 * Draws the list: the last few tricks down the left side, the latest at the bottom, each older one
 * smaller and fainter. A trick is white while it runs and green once it has landed. Tricks still on
 * the list keep their elements, so only one that lands as it is watched makes its little jump.
 */
function renderTrickOverlay(entries: TrickEntry[]): void {
  const shown = entries.slice(-TRICK_LIST_STEPS.length);
  const existing = new Map([...trickOverlay.children].map(child => [(child as HTMLElement).dataset.line, child as HTMLElement]));
  const tricks = shown.map((entry, index) => {
    const trick = existing.get(String(entry.lineIndex)) ?? document.createElement("span");
    existing.delete(String(entry.lineIndex));
    const landing = trick.dataset.line !== undefined && entry.done && !trick.classList.contains("is-done");
    if (landing) trick.classList.add("just-landed");
    else if (!entry.done) trick.classList.remove("just-landed");
    trick.dataset.line = String(entry.lineIndex);
    trick.textContent = trickLabel(entry);
    trick.classList.toggle("is-done", entry.done);
    const { size, opacity } = TRICK_LIST_STEPS[shown.length - 1 - index];
    trick.style.fontSize = `${size}em`;
    trick.style.opacity = String(opacity);
    return trick;
  });
  // Moving an element would restart its jump, so only those out of place are.
  for (const gone of existing.values()) gone.remove();
  tricks.forEach((trick, index) => {
    const there = trickOverlay.children[index];
    if (there !== trick) trickOverlay.insertBefore(trick, there ?? null);
  });
  trickOverlay.hidden = entries.length === 0 || !showTrickList;
}

/** The list as a burn-in draws it: the stage's names, uppercased the way the stylesheet shows them. */
function burnInTerms(entries: TrickEntry[]): OverlayTerm[] {
  return entries.map(entry => ({ text: trickLabel(entry).toUpperCase(), done: entry.done, landsAt: entry.landsAt }));
}

/** Wall-clock time (ms) when the current routine reached its final beat, for fading the list out. */
let trickOverlayEndedAt: number | null = null;

/** Rebuilds the list when the beat has moved it on, and fades it away once the routine ends. */
function updateTrickOverlay(beat: number, now: number): void {
  const entries = routineTrickEntries(beat);
  const signature = entries.map(entry => `${entry.lineIndex}:${entry.played}:${entry.done}`).join("|");
  if (signature !== lastTrickSignature) {
    lastTrickSignature = signature;
    renderTrickOverlay(entries);
  }
  if (activeRoutineEndBeat !== undefined && beat >= activeRoutineEndBeat) {
    trickOverlayEndedAt ??= now;
    const opacity = signOffOpacity((now - trickOverlayEndedAt) / 1000);
    if (opacity <= 0) {
      trickOverlay.style.opacity = "";
      trickOverlay.hidden = true;
    } else {
      trickOverlay.style.opacity = opacity < 1 ? String(opacity) : "";
    }
  } else if (trickOverlayEndedAt !== null) {
    trickOverlayEndedAt = null;
    trickOverlay.style.opacity = "";
    trickOverlay.hidden = entries.length === 0 || !showTrickList;
  }
}

/** Empties the trick list, on leaving routine playback or starting another routine. */
function clearTrickOverlay(): void {
  lastTrickSignature = undefined;
  trickOverlayEndedAt = null;
  trickOverlay.style.opacity = "";
  trickOverlay.classList.remove("is-dropped");
  trickOverlay.replaceChildren();
  trickOverlay.hidden = true;
}

/** Turns the trick list red, after a collision has dropped a prop. */
function failTrickOverlay(): void {
  if (trickOverlay.hidden) return;
  trickOverlay.classList.add("is-dropped");
}

/** Whether the trick list is drawn over the video, set by the panel's checkbox. */
let showTrickList = trickListToggle.checked;

trickListToggle.addEventListener("change", () => {
  showTrickList = trickListToggle.checked;
  // The next frame rebuilds the list from the beat it is on, so forgetting what the
  // list showed brings it straight back rather than waiting for the next trick to start.
  lastTrickSignature = undefined;
  if (!showTrickList) trickOverlay.hidden = true;
});

/** Remembers which routine the dropdown is on, for the next load. */
function rememberSelectedRoutine(name: string): void {
  try {
    if (name && findRoutine(name)) {
      localStorage.setItem(ROUTINES_SELECTED_KEY, name);
    } else {
      localStorage.removeItem(ROUTINES_SELECTED_KEY);
    }
  } catch (e) {
    // Ignore storage errors
  }
}

/** Loads what the box should hold: an edited draft survives a reload. */
function loadRoutineIntoEditor(selected: string, draft?: { script: string; name: string }): void {
  const saved = selected ? findRoutine(selected) : undefined;
  if (saved) {
    routineSelect.value = selected;
    routineName = draft && draft.name.trim().length > 0 ? draft.name : saved.name;
    routineEditor.value = draft && draft.script.length > 0 ? draft.script : saved.script;
  } else {
    routineName = draft?.name ?? "";
    routineEditor.value = draft?.script ?? "";
  }
  refreshRoutineEditedMarker();
  autoSizeRoutineEditor();
  renderRoutineOverlay(-1);
}

/** Picks up what another tab has saved, renamed or deleted. */
function refreshSavedRoutines(): void {
  routineStore.refresh();
  updateRoutineDropdown();
  refreshRoutineEditedMarker();
}

window.addEventListener("storage", event => {
  // A null key is the whole of storage being cleared.
  if (event.key === ROUTINES_STORAGE_KEY || event.key === null) refreshSavedRoutines();
});

/**
 * Makes a change to the saved routines and says how it went. When the browser will not store it,
 * the change stays on the page, so Export can still keep it.
 */
function changeSavedRoutines(changes: RoutineChanges, done: string): void {
  const stored = routineStore.change(changes);
  message.textContent = stored
    ? done
    : `${done} But this browser could not store the change, so it will be lost when the page closes. `
      + "Its storage may be full or blocked. Use Export to keep your routines in a file.";
  message.className = stored ? "message success" : "message error";
}

function loadSavedRoutines() {
  const draft = readRoutineDraft();

  routineStore.refresh();
  updateRoutineDropdown();

  let selected = "";
  try {
    selected = localStorage.getItem(ROUTINES_SELECTED_KEY) ?? "";
  } catch (e) {
    // Ignore storage errors
  }
  // The draft is what the box last held, so a reload keeps the edits rather than
  // restoring the saved copy. The * marker says the two differ.
  loadRoutineIntoEditor(selected, draft);
  // The routine in view first, then the rest in the background.
  warmSelectedRoutine();
  warmSavedRoutines();
}

/** A routine name escaped for markup, in option text and attribute alike. */
function escapePickerText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The picker's section for a routine: the object count its build reported, or Other
 * while the build has not run yet (or failed). The count comes from the script, not
 * the name, so an unnamed routine is grouped just as well as a shipped one.
 */
function routineSectionLabel(script: string): string {
  const count = routineBallCounts.get(script);
  return count === undefined ? "Other" : `${count} object${count === 1 ? "" : "s"}`;
}

/**
 * Rebuilds the picker: the user's saved routines first, in one Saved section, then the
 * built-in ones in a section per object count, in count order, with Other last for
 * routines whose count is not known. The rebuild is skipped when the markup has not
 * changed, so a warm-up never disturbs an open list.
 */
function updateRoutineDropdown() {
  const previousValue = routineSelect.value;
  const byName = (left: string, right: string) => left.localeCompare(right);
  const option = (name: string) => {
    const escaped = escapePickerText(name);
    return `<option value="${escaped}">${escaped}</option>`;
  };
  const markup = ['<option value="">-- New Routine --</option>'];
  const saved = Object.keys(routineStore.routines).sort(byName);
  if (saved.length > 0) {
    markup.push('<optgroup label="Saved">', ...saved.map(option), "</optgroup>");
  }
  const sections = new Map<string, string[]>();
  for (const routine of Object.values(builtinRoutines)) {
    const section = routineSectionLabel(routine.script);
    sections.set(section, [...(sections.get(section) ?? []), routine.name]);
  }
  const ordered = [...sections].sort(([left], [right]) => {
    if (left === "Other") return 1;
    if (right === "Other") return -1;
    return Number.parseInt(left, 10) - Number.parseInt(right, 10);
  });
  for (const [label, names] of ordered) {
    markup.push(`<optgroup label="${escapePickerText(`Built-in · ${label}`)}">`, ...names.sort(byName).map(option), "</optgroup>");
  }
  const next = markup.join("");
  if (next === routineDropdownMarkup) return;
  routineDropdownMarkup = next;
  routineSelect.innerHTML = next;
  routineSelect.value = findRoutine(previousValue) ? previousValue : "";
  updateRoutineStepButtons();
}

/**
 * Records the object count a finished build reported, so the picker can group by it.
 * Counts are keyed on the script and outlive the compiler's cache, so a settings
 * change does not send a routine back to Other.
 */
function noteRoutineBallCount(script: string, routine: RoutineScriptResult): void {
  const count = routine.schedule.ballCount;
  if (routineBallCounts.get(script) === count) return;
  routineBallCounts.set(script, count);
  scheduleRoutineDropdownRefresh();
}

let routineDropdownRefreshQueued = false;

/**
 * Rebuilds the picker at most once a frame, so the run of background warm-ups that
 * follows a load settles the sections in one go rather than on every build.
 */
function scheduleRoutineDropdownRefresh(): void {
  if (routineDropdownRefreshQueued) return;
  routineDropdownRefreshQueued = true;
  requestAnimationFrame(() => {
    routineDropdownRefreshQueued = false;
    updateRoutineDropdown();
  });
}

/**
 * The routines the app ships with, in src/routines.json. The file is bundled into the app,
 * so they are in the picker from the first frame. They are read-only and never stored, so
 * a change to the file reaches every browser; an edit to one is kept by saving it under a
 * name of its own.
 */
function loadBuiltinRoutines(): void {
  let shipped: SavedRoutine[];
  try {
    shipped = parseRoutineFile(shippedRoutinesText).routines;
    // Each one carries its object count, so the picker groups it before any build has run.
    // The shipped routines test checks every count against the build.
    const counts = (JSON.parse(shippedRoutinesText) as { routines: { name: string; objects?: number }[] }).routines;
    for (const routine of shipped) {
      const objects = counts.find(entry => entry.name === routine.name)?.objects;
      if (objects !== undefined) routineBallCounts.set(routine.script, objects);
    }
  } catch (e) {
    // A damaged shipped file must not stop the app starting.
    return;
  }
  builtinRoutines = Object.fromEntries(shipped.map(routine => [routine.name, routine]));
  // Older versions copied the shipped routines into storage. Those copies, edited or
  // not, give way to the built-in of the same name, so a name means one routine. Otherwise it
  // is the user's own, saved before a built-in took its name: it is kept, under a new one.
  let copiedByOlderVersion = false;
  try {
    copiedByOlderVersion = localStorage.getItem(ROUTINES_BUILTIN_KEY) !== null;
  } catch (e) {
    // Ignore storage errors
  }
  const changes = new Map<string, string | undefined>();
  for (const { name, script } of Object.values(routineStore.routines).filter(routine => builtinRoutines[routine.name])) {
    changes.set(name, undefined);
    if (!copiedByOlderVersion && script !== builtinRoutines[name].script) {
      changes.set(copyNameFor(name, [...allRoutineNames(), ...changes.keys()]), script);
    }
  }
  if (changes.size > 0) routineStore.change(changes);
  try {
    localStorage.removeItem(ROUTINES_BUILTIN_KEY);
  } catch (e) {
    // Ignore storage errors
  }
  updateRoutineDropdown();

  // The saved routines loaded before the built-ins arrived, so a remembered built-in is
  // loaded now, with its draft, in place of any old stored copy the box was given. A first run, with no draft at all, lands on the first
  // shipped routine so there is something to play.
  const draft = readRoutineDraft();
  let remembered = "";
  try {
    remembered = localStorage.getItem(ROUTINES_SELECTED_KEY) ?? "";
  } catch (e) {
    // Ignore storage errors
  }
  if (builtinRoutines[remembered]) {
    loadRoutineIntoEditor(remembered, draft);
    warmSelectedRoutine();
  } else if (routineSelect.value === "" && draft === undefined && shipped.length > 0) {
    loadRoutineIntoEditor(shipped[0].name);
    rememberSelectedRoutine(shipped[0].name);
    rememberRoutineDraft();
  }
  warmSavedRoutines();
}

/**
 * Puts playback back to the start and drops the routine the stage was running. The
 * highlighted script line, the timeline and the trick list all describe that routine,
 * and the picker has moved on from it, so none of them may outlive the pick.
 */
function leaveRoutinePlayback(): void {
  // A routine that is still compiling must not take over afterwards.
  routinePlayToken += 1;
  if (clock.playing) setPlaybackState(false);
  activeRoutineLines = undefined;
  syncRoutinePause();
  renderer.setRoutineLines(undefined);
  activeRoutineEndBeat = undefined;
  activeRoutineScript = undefined;
  routineTimelineContainer.style.display = "none";
  routineTimeline.value = "0";
  clearRoutineHighlight();
  clearTrickOverlay();
  clock.reset();
  previousAudioBeat = 0;
}

/** The second renderer, once a second view has been chosen. */
let secondRenderer: JugglingRenderer | undefined;

/**
 * Shows a second camera view beside the first, or takes it away. The second renderer is
 * built on first use and kept in step by the mirror link afterwards, so this only has to
 * give it its own view and the state it was not there to see.
 */
function setSecondView(view: CameraView | ""): void {
  if (view === "") {
    if (secondRenderer !== undefined) {
      renderer.setMirror(undefined);
      secondRenderer.endExport();
      secondRenderer = undefined;
    }
    stageSecond.hidden = true;
    exportOrientation.disabled = false;
    return;
  }
  if (secondRenderer === undefined) {
    secondRenderer = new JugglingRenderer(stageSecond, renderer.getLocation(), renderer.getCrowdDensity());
    // The picker owns this camera: dragging the stage must keep orbiting the first view.
    secondRenderer.setInteractive(false);
    secondRenderer.onPropClick = ballId => renderer.toggleHighlight(ballId);
    // The props are the first view's, not this renderer's own default.
    secondRenderer.setPropType(renderer.propType);
    secondRenderer.clubColor = renderer.clubColor;
    secondRenderer.ringColor = renderer.ringColor;
    secondRenderer.setLabelsVisible(labelsVisible);
    secondRenderer.setFullResolutionShadows(renderer.hasFullResolutionShadows());
    secondRenderer.setLocation(renderer.getLocation());
    secondRenderer.setLabelOrder(currentPattern ? siteswapLabelOrder([currentPattern]) : []);
    // The two share the throws, so both have to give them the same skill.
    secondRenderer.attempt = renderer.attempt;
    secondRenderer.setCompetence(Number(competence.value) / 100);
    if (schedule !== undefined) secondRenderer.setSchedule(schedule);
    secondRenderer.setRoutineLines(routineFramingLines());
    const style = document.querySelector<HTMLSelectElement>("#throw-style")?.value;
    if (style !== undefined) secondRenderer.setRestingThrowStyle(style as ThrowStyle);
    renderer.setMirror(secondRenderer);
  }
  stageSecond.hidden = false;
  // Two views are two vertical videos side by side, so the orientation picker has nothing
  // to choose while they are on.
  exportOrientation.disabled = true;
  secondRenderer.setCameraView(view);
  // The pair shares one zoom: the second view follows the view the first one is showing.
  secondRenderer.setZoomSource(renderer.getCameraView());
  // Join the routine where it already is: the live loop only re-frames on a line change.
  const active = activeRoutineLines?.find(line => clock.beat >= line.startBeat && clock.beat < line.endBeat);
  secondRenderer.reframe(false, active === undefined ? undefined : {
    start: active.startBeat,
    end: active.endBeat,
    secondsPerBeat: 60 / (active.tempo ?? clock.targetTempo),
  });
}

secondViewSelect.addEventListener("change", () => {
  setSecondView(secondViewSelect.value as CameraView | "");
});

/**
 * Loads the pick in the script box and parks it at its own first beat, whether it came
 * from the dropdown or from the New button. The old routine's place must not outlive the
 * pick: stop it, drop its state and rewind, so the stage, the highlighted line and the
 * trick list all start at the top of the routine now in the box rather than carrying the
 * last routine's place across. An empty pick (New) clears the box and stops there.
 */
function pickRoutine(selected: string): void {
  addressRoutineHash = "";
  leaveRoutinePlayback();
  // The built-in routines are demos, so each opens from the front whatever view the last one was
  // left on. A view picked after that is kept, through a replay too.
  if (builtinRoutines[selected]) {
    releaseScriptCamera();
    applyCameraView("front");
  }
  // Picking a routine loads its saved copy, so the draft follows it.
  loadRoutineIntoEditor(selected);
  rememberRoutineDraft();
  rememberSelectedRoutine(selected);
  // Compile it now, so pressing Play Routine starts at once.
  warmSelectedRoutine();
  void playRoutine(routineEditor.value, false);
}

routineSelect.addEventListener("change", () => pickRoutine(routineSelect.value));

/**
 * Steps to the routine above or below in the dropdown's order, like the catalogue's Previous
 * and Next. "-- New Routine --" is not a routine, so the steps skip it; from it, Next goes
 * to the first routine and Previous to the last.
 */
function stepRoutine(step: -1 | 1): void {
  const names = [...routineSelect.options].map(option => option.value).filter(name => name !== "");
  if (names.length === 0) return;
  const index = names.indexOf(routineSelect.value);
  const next = index === -1
    ? (step === 1 ? 0 : names.length - 1)
    : index + step;
  if (next < 0 || next >= names.length) return;
  routineSelect.value = names[next];
  pickRoutine(names[next]);
}

routinePrevBtn.addEventListener("click", () => stepRoutine(-1));
routineNextBtn.addEventListener("click", () => stepRoutine(1));

// The same pick as the dropdown's "-- New Routine --" line, without the scrolling: the
// option stays at the top of a list that grows with every saved routine.
newRoutineBtn.addEventListener("click", () => {
  routineSelect.value = "";
  pickRoutine("");
});

let lastRandomScript: string | undefined;

/** Puts a made-up routine in the script box and plays it, asking first if that would lose unsaved work. */
document.querySelector<HTMLButtonElement>("#random-routine")!.addEventListener("click", () => {
  if (routineIsEdited() && routineEditor.value !== lastRandomScript &&
    !confirm("Replace the script in the box? It has changes that are not saved.")) return;
  lastRandomScript = randomRoutineScript();
  routineSelect.value = "";
  loadRoutineIntoEditor("", { script: lastRandomScript, name: "" });
  rememberRoutineDraft();
  rememberSelectedRoutine("");
  void playRoutine(lastRandomScript);
});

/** Stores the script box under a name, asking before it replaces a different script. */
function saveRoutineAs(name: string): void {
  if (builtinRoutines[name]) {
    message.textContent = `"${name}" is a built-in routine. Save it under another name.`;
    message.className = "message error";
    return;
  }
  refreshSavedRoutines();
  const existing = routineStore.routines[name];
  if (existing) {
    if (existing.script === routineEditor.value && !routineStore.hasUnsaved) {
      message.textContent = `Routine "${name}" is already saved with this script.`;
      message.className = "message";
      return;
    }
    // Saving over a different script is easy to do by accident: the * marker shows a
    // routine that has been edited, so a Save would silently replace the saved copy.
    if (existing.script !== routineEditor.value && !confirm(`Overwrite the saved routine "${name}"? Choose Cancel and rename it to keep both.`)) return;
  }
  changeSavedRoutines(new Map([[name, routineEditor.value]]), `Routine "${name}" saved.`);
  updateRoutineDropdown();
  // The picker groups by object count, which only a build supplies, so the newly saved
  // script is compiled now rather than waiting for the next load.
  warmSelectedRoutine();
  routineSelect.value = name;
  routineName = name;
  rememberSelectedRoutine(name);
  rememberRoutineDraft();
  refreshRoutineEditedMarker();
}

saveRoutineBtn.addEventListener("click", () => {
  const name = routineName.trim();
  // A built-in routine is read-only, so saving one asks for a name of its own.
  if (builtinRoutines[name]) {
    openNameDialog("Save as your own routine", "Save", copyNameFor(name, allRoutineNames()), saveRoutineAs);
    return;
  }
  if (name) {
    saveRoutineAs(name);
    return;
  }
  // A new routine has no name yet, and the panel has no name box to type one into, so
  // the name dialog asks for it before anything is stored.
  openNameDialog("Name this routine", "Save", "", saveRoutineAs);
});

/**
 * Stores the box under another name. Save writes over the routine the box is on and Rename moves
 * that routine, so this is the one way to keep an edit as well as the routine it came from: the
 * dialog always opens, on a free name rather than the current one, and the saved routine stays
 * exactly as it was - the box then follows the copy, so a later Save updates the copy.
 */
saveAsRoutineBtn.addEventListener("click", () => {
  openNameDialog("Save routine as", "Save As", copyNameFor(routineName, allRoutineNames()), saveRoutineAs);
});

renameRoutineBtn.addEventListener("click", () => {
  const from = routineSelect.value;
  if (!from || !routineStore.routines[from]) {
    message.textContent = "Pick a saved routine to rename.";
    message.className = "message error";
    return;
  }
  openNameDialog("Rename routine", "Rename", from, (to) => {
    if (to === from) {
      message.textContent = `Routine "${from}" is already called that.`;
      message.className = "message";
      return;
    }
    refreshSavedRoutines();
    if (findRoutine(to)) {
      // Renaming onto another routine would replace it: keep both with Save instead,
      // which stores the script box under the new name and leaves the old one alone.
      message.textContent = `A routine called "${to}" already exists. Save it to keep both.`;
      message.className = "message error";
      return;
    }
    // The name changes; the saved script stays exactly as it was, so edits in the box
    // are still unsaved and the * marker stays up.
    const renamed = routineStore.routines[from];
    if (!renamed) {
      message.textContent = `Routine "${from}" has been renamed or deleted in another tab.`;
      message.className = "message error";
      return;
    }
    changeSavedRoutines(new Map([[from, undefined], [to, renamed.script]]), `Routine "${from}" renamed to "${to}".`);
    updateRoutineDropdown();
    routineSelect.value = to;
    routineName = to;
    rememberSelectedRoutine(to);
    rememberRoutineDraft();
    refreshRoutineEditedMarker();
  });
});

deleteRoutineBtn.addEventListener("click", () => {
  const name = routineSelect.value;
  if (builtinRoutines[name]) {
    message.textContent = "Built-in routines can't be deleted.";
    message.className = "message error";
    return;
  }
  if (name && routineStore.routines[name]) {
    if (!confirm(`Are you sure you want to delete the routine "${name}"?`)) return;
    changeSavedRoutines(new Map([[name, undefined]]), `Routine "${name}" deleted.`);
    updateRoutineDropdown();
    routineEditor.value = "";
    routineName = "";
    rememberRoutineDraft();
    refreshRoutineEditedMarker();
  }
});

exportRoutinesBtn.addEventListener("click", () => {
  const routines = Object.values(routineStore.routines);
  if (routines.length === 0) {
    message.textContent = "There are no saved routines to export.";
    message.className = "message error";
    return;
  }
  const blob = new Blob([serializeRoutines(routines)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "routines.json";
  link.click();
  URL.revokeObjectURL(url);
  message.textContent = `Exported ${routines.length} routine${routines.length === 1 ? "" : "s"}.`;
  message.className = "message success";
});

importRoutinesBtn.addEventListener("click", () => importRoutinesInput.click());

importRoutinesInput.addEventListener("change", () => {
  const file = importRoutinesInput.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = parseRoutineFile(String(reader.result));
      refreshSavedRoutines();
      // A routine named like a built-in is the built-in, which is not stored, so it is skipped.
      const incoming = parsed.routines.filter(routine => !builtinRoutines[routine.name]);
      const skipped = parsed.skipped + parsed.routines.length - incoming.length;
      const clashes = incoming.filter(routine => {
        const existing = routineStore.routines[routine.name];
        return existing !== undefined && existing.script !== routine.script;
      });
      // Replacing a saved routine is worth asking about; the rest of the file is
      // imported either way.
      const replace = clashes.length > 0 && confirm(
        `${clashes.length} routine${clashes.length === 1 ? "" : "s"} in the file ` +
        `${clashes.length === 1 ? "already exists with a different script" : "already exist with a different script"}. ` +
        `Replace ${clashes.length === 1 ? "it" : "them"}?` +
        ` Cancel keeps the copies you have and adds the rest.`,
      );
      const merged = mergeRoutines(Object.values(routineStore.routines), incoming, replace);
      // Every imported routine is one of: added, replaced, kept (a different script
      // left alone), or unchanged (already saved exactly).
      const unchanged = incoming.length - merged.added - merged.replaced - merged.kept;
      const parts = [
        ...(merged.added > 0 ? [`${merged.added} added`] : []),
        ...(merged.replaced > 0 ? [`${merged.replaced} replaced`] : []),
        ...(merged.kept > 0 ? [`${merged.kept} kept`] : []),
        ...(unchanged > 0 ? [`${unchanged} unchanged`] : []),
        ...(skipped > 0 ? [`${skipped} skipped`] : []),
      ];
      const changed = merged.routines.filter(({ name, script }) => routineStore.routines[name]?.script !== script);
      changeSavedRoutines(
        new Map(changed.map(({ name, script }) => [name, script])),
        `Imported ${incoming.length} routine${incoming.length === 1 ? "" : "s"}: ${parts.join(", ")}.`,
      );
      updateRoutineDropdown();
      refreshRoutineEditedMarker();
      // The imported routines are new to the compiler: warm them so the picker can
      // group them by the object count each one builds to.
      warmSavedRoutines();
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : "That file could not be read.";
      message.className = "message error";
    } finally {
      // So the same file can be chosen a second time.
      importRoutinesInput.value = "";
    }
  };
  reader.onerror = () => {
    message.textContent = "That file could not be read.";
    message.className = "message error";
    importRoutinesInput.value = "";
  };
  reader.readAsText(file);
});

/** Where each trick starts on the timeline, in beats, and its name as the trick list writes it. */
let routineTicks: { beat: number; name: string }[] = [];
const routineTickMarks = document.querySelector<HTMLDivElement>("#routine-ticks")!;
const routineTickName = document.querySelector<HTMLDivElement>("#routine-tick-name")!;
/** The width of the slider's thumb, whose middle runs from half of it in from one end to half in from the other. */
const TIMELINE_THUMB = 16;
/** How near a tick, in pixels, a drag of the timeline catches on it. */
const TIMELINE_SNAP = 7;

/** Marks the start of every trick on the timeline. A line's repeats are one trick, marked once. */
function renderRoutineTicks(): void {
  const lines = activeRoutineLines ?? [];
  const names = routineTrickEntries(Infinity);
  routineTicks = lines.filter((line, index) => line.lineIndex !== lines[index - 1]?.lineIndex)
    .map((line, index) => ({ beat: line.startBeat, name: names[index]?.name ?? "" }));
  const end = Number(routineTimeline.max);
  routineTickMarks.replaceChildren(...routineTicks.map(({ beat }) => {
    const mark = document.createElement("i");
    mark.style.left = `${beat / end * 100}%`;
    return mark;
  }));
}

/** The beat the timeline is at under the pointer. */
function timelineBeatAt(clientX: number): number {
  const { left, width } = routineTimeline.getBoundingClientRect();
  return Math.min(Math.max((clientX - left - TIMELINE_THUMB / 2) / (width - TIMELINE_THUMB), 0), 1) * Number(routineTimeline.max);
}

/** The start of a trick that `beat` is close enough to to catch on, never reaching past a third of the way to the next. */
function snappedToTick(beat: number): number {
  const reach = TIMELINE_SNAP / (routineTimeline.clientWidth - TIMELINE_THUMB) * Number(routineTimeline.max);
  const near = routineTicks.find((tick, index) => {
    const gap = beat < tick.beat ? tick.beat - (routineTicks[index - 1]?.beat ?? -Infinity) : (routineTicks[index + 1]?.beat ?? Infinity) - tick.beat;
    return Math.abs(beat - tick.beat) <= Math.min(reach, gap / 3);
  });
  return near?.beat ?? beat;
}

function showTickName(clientX: number): void {
  const beat = snappedToTick(timelineBeatAt(clientX));
  const trick = routineTicks.findLast(tick => tick.beat <= beat + 1e-6);
  routineTickName.hidden = !trick?.name;
  if (!trick?.name) return;
  routineTickName.textContent = trick.name;
  // Over the pointer, and kept within the timeline's own width.
  const { left, width } = routineTimeline.getBoundingClientRect();
  const half = routineTickName.offsetWidth / 2;
  routineTickName.style.left = `${Math.min(Math.max(clientX - left, half), Math.max(half, width - half))}px`;
}

let draggingTimeline = false;
routineTimeline.addEventListener("pointerdown", event => { draggingTimeline = true; showTickName(event.clientX); });
routineTimeline.addEventListener("pointermove", event => showTickName(event.clientX));
for (const end of ["pointerup", "pointercancel"]) routineTimeline.addEventListener(end, () => { draggingTimeline = false; });
routineTimeline.addEventListener("pointerleave", () => { if (!draggingTimeline) routineTickName.hidden = true; });
routineTimeline.addEventListener("change", () => { if (!routineTimeline.matches(":hover")) routineTickName.hidden = true; });

routineTimeline.addEventListener("input", () => {
  if (schedule && activeRoutineLines) {
    const beat = parseFloat(routineTimeline.value);
    // Only a drag catches on the ticks: the arrow keys step a little at a time, and could not leave one.
    seekRoutine(draggingTimeline ? snappedToTick(beat) : beat);
  }
});

playRoutineBtn.addEventListener("click", () => {
  void playRoutine(routineEditor.value).then(() => {
    // A script that did not build stays open, with the reason above it.
    if (!routineMessage.classList.contains("success")) return;
    setScriptWindowOpen(false);
    hideSidebarToWatch();
  });
});

const aiPromptInput = document.querySelector<HTMLTextAreaElement>("#ai-routine-prompt")!;
const aiProviderSelect = document.querySelector<HTMLSelectElement>("#ai-routine-provider")!;
const aiGenerateBtn = document.querySelector<HTMLButtonElement>("#ai-routine-generate")!;
const aiCopyBtn = document.querySelector<HTMLButtonElement>("#ai-routine-copy")!;
const aiStatus = document.querySelector<HTMLElement>("#ai-routine-status")!;

const AI_PROMPT_STORAGE_KEY = "juggling.aiRoutinePrompt";
const AI_CACHE_STORAGE_KEY = "juggling.aiRoutineCache";
const AI_CACHE_MAX_ENTRIES = 100;

function normalizeAiPromptKey(prompt: string): string {
  return prompt.trim().toLowerCase().replace(/\s+/g, " ");
}

function readAiRoutineCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(AI_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeAiRoutineCache(key: string, script: string): void {
  try {
    const cache = readAiRoutineCache();
    // Refresh insertion order so the most recently used entries are kept.
    delete cache[key];
    cache[key] = script;
    const keys = Object.keys(cache);
    if (keys.length > AI_CACHE_MAX_ENTRIES) {
      for (const oldKey of keys.slice(0, keys.length - AI_CACHE_MAX_ENTRIES)) delete cache[oldKey];
    }
    localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Cache is best-effort when browser storage is full or blocked.
  }
}

try {
  const savedPrompt = localStorage.getItem(AI_PROMPT_STORAGE_KEY);
  if (savedPrompt) aiPromptInput.value = savedPrompt;
} catch { /* Storage unavailable. */ }

aiPromptInput.addEventListener("input", () => {
  try {
    localStorage.setItem(AI_PROMPT_STORAGE_KEY, aiPromptInput.value);
  } catch { /* Storage unavailable. */ }
});

function setAiStatus(text: string, isError = false): void {
  aiStatus.textContent = text;
  aiStatus.className = isError ? "ai-routine-status error" : "ai-routine-status";
  aiStatus.hidden = text.length === 0;
}

void fetch(`${import.meta.env.BASE_URL}api/ai-status`, { cache: "no-store" })
  .then(res => (res.ok ? res.json() as Promise<{ workersAi?: boolean; deepseek?: boolean; remaining?: number; limit?: number }> : undefined))
  .then(status => {
    if (!status) return;
    if (status.workersAi && status.deepseek) {
      aiProviderSelect.hidden = false;
    } else if (status.deepseek && !status.workersAi) {
      aiProviderSelect.value = "deepseek";
    }
    if (status.remaining !== undefined && status.limit !== undefined) {
      setAiStatus(`${status.remaining}/${status.limit} generations left today.`);
    }
  })
  .catch(() => { /* Copy prompt still works when offline or on static preview. */ });

async function requestAiRoutine(
  prompt: string,
  previousScript?: string,
  compilerError?: string,
): Promise<{ script: string; provider: string; remaining?: number; limit?: number }> {
  const response = await fetch(`${import.meta.env.BASE_URL}api/generate-routine`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      previousScript,
      compilerError,
      provider: aiProviderSelect.value,
    }),
  });
  const payload = await response.json().catch(() => ({})) as {
    script?: string;
    provider?: string;
    remaining?: number;
    limit?: number;
    error?: string;
  };
  if (!response.ok || !payload.script) {
    throw new Error(payload.error || `AI request failed (${response.status})`);
  }
  return {
    script: payload.script,
    provider: payload.provider ?? aiProviderSelect.value,
    remaining: payload.remaining,
    limit: payload.limit,
  };
}

async function generateRoutineFromPrompt(): Promise<void> {
  const prompt = aiPromptInput.value.trim();
  if (!prompt) {
    setAiStatus("Type what kind of routine you want first.", true);
    aiPromptInput.focus();
    return;
  }
  const cacheKey = normalizeAiPromptKey(prompt);
  // Every act has to build with the settings it will be played with.
  const check = async (script: string): Promise<void> => {
    for (const act of splitRoutineActs(script, currentProp())) {
      await routineCompiler.compile(act.script, actSettings(act));
    }
  };
  const cachedScript = readAiRoutineCache()[cacheKey];
  // Older versions could keep a script that does not build: that one is asked for again.
  if (cachedScript && await routineProblem(check, cachedScript) === undefined) {
    routineEditor.value = cachedScript;
    routineEditor.dispatchEvent(new Event("input"));
    setAiStatus("Loaded cached result.");
    await playRoutine(cachedScript);
    return;
  }
  aiGenerateBtn.disabled = true;
  aiPromptInput.disabled = true;
  setAiStatus("Generating routine…");
  try {
    const { result, problem } = await requestCheckedRoutine(
      (previousScript, compilerError) => requestAiRoutine(prompt, previousScript, compilerError),
      check,
      () => setAiStatus("Refining routine syntax…"),
    );
    if (problem === undefined) writeAiRoutineCache(cacheKey, result.script);
    routineEditor.value = result.script;
    routineEditor.dispatchEvent(new Event("input"));
    const quota = result.remaining !== undefined && result.limit !== undefined
      ? ` (${result.remaining}/${result.limit} left today)`
      : "";
    if (problem === undefined) setAiStatus(`Routine generated${quota}.`);
    else setAiStatus(`The AI's script still has a mistake${quota}: ${problem} Correct it in the script box, or generate again.`, true);
    await playRoutine(result.script);
  } catch (err) {
    setAiStatus(err instanceof Error ? err.message : "Failed to generate routine.", true);
  } finally {
    aiGenerateBtn.disabled = false;
    aiPromptInput.disabled = false;
  }
}

aiGenerateBtn.addEventListener("click", () => { void generateRoutineFromPrompt(); });
aiPromptInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void generateRoutineFromPrompt();
  }
});
aiCopyBtn.addEventListener("click", () => {
  const fullPrompt = buildCopyableAiPrompt(aiPromptInput.value);
  void navigator.clipboard.writeText(fullPrompt)
    .then(() => { setAiStatus("Copied prompt — paste into ChatGPT, Claude, or Gemini."); })
    .catch(() => { setAiStatus("Could not access clipboard.", true); });
});

/**
 * Compiled routines live in the compiler, keyed on the script and on every setting
 * a build reads. Building one used to freeze the page for the better part of a
 * second; it now runs in a worker, and saved routines are compiled ahead of time,
 * so pressing Play Routine is instant.
 */
const routineCompiler = new RoutineCompiler((script, settings) => {
  const made = readyRoutines[readyRoutineId(script, settings.propType!)];
  if (made?.key !== textHash(routineBuildKey(script, settings))) return undefined;
  return fetch(`${import.meta.env.BASE_URL}${made.file}`)
    .then(response => response.ok ? response.text() : Promise.reject(new Error(`${made.file}: ${response.status}`)))
    .then(unpackRoutine);
});

/** The catch width an act is juggled at: a built-in one's was worked out by the build. */
function actCatchWidthCm({ script, prop }: Pick<RoutineActSpec, "script" | "prop">): number | undefined {
  const made = readyRoutines[readyRoutineId(script, prop)];
  return made ? made.catchWidthCm : routineCatchWidthCm(script, prop);
}

// The picker groups by object count, which only a build knows: every finished build
// hands its count over, the background warm-ups included.
routineCompiler.setCompiledListener(noteRoutineBallCount);

/**
 * Forgets the compiled routines, for the one input the cache key cannot see: the
 * custom tempo table, which is handed to the worker as a whole string.
 */
function forgetBuiltRoutine(): void {
  routineCompiler.forget();
}

/**
 * Compiles the routine in the editor now, so pressing Play Routine is instant.
 */
function warmSelectedRoutine(): void {
  const [act] = splitRoutineActs(routineEditor.value, currentProp());
  if (act && readyRoutines[readyRoutineId(act.script, act.prop)]) {
    void routineCompiler.compile(act.script, actSettings(act)).catch(() => undefined);
    return;
  }
  routineCompiler.warmNext(routineEditor.value);
}

/**
 * Compiles the user's saved routines in the background, so playing one is instant and the
 * picker learns its object count. The build happens in a worker, so this costs the page no
 * time. The built-in ones carry their counts, and are only built when one is picked: all of
 * them at every start was most of a minute's work.
 */
function warmSavedRoutines(): void {
  routineCompiler.warmAll(Object.values(routineStore.routines).map(routine => routine.script));
}

/**
 * The wait between a cold build and the routine it produces, over the stage. The build
 * happens in the worker, so the page keeps drawing and the click can look as if it did
 * nothing: this says what the wait is for, in the middle of the frame, while the pattern
 * that was running waits underneath it. The play that showed it owns it, so a newer play
 * takes the overlay over rather than having its own wait hidden by an older build.
 */
const compileOverlay = document.querySelector<HTMLDivElement>("#compile-overlay")!;
let compileOverlayOwner = 0;

function showCompileOverlay(token: number): void {
  compileOverlayOwner = token;
  compileOverlay.hidden = false;
}

/** Takes the overlay down, unless a newer play has taken it over. */
function hideCompileOverlay(token: number): void {
  if (compileOverlayOwner !== token) return;
  compileOverlay.hidden = true;
}

/**
 * Builds a scripted routine and puts it on the stage, started or parked. The script is
 * the only input because a collision restarts the same routine rather than falling back
 * to one pattern. A routine that is not compiled yet parks the stage for the wait, so a
 * pattern is never left running against a routine that is not built.
 */
async function playRoutine(script: string, play = true): Promise<void> {
  if (!script.trim()) return;
  // The same routine again keeps the props it was split with: its last act has moved the prop
  // picker on, and an opening line that names no prop would take that one instead.
  const acts = activeRoutineActs?.fullScript === script
    ? activeRoutineActs.acts
    : splitRoutineActs(script, currentProp());
  activeRoutineActs = acts.length > 1 ? { acts, index: 0, fullScript: script } : undefined;
  await playRoutineAct(acts[0], play, script);
  // Pre-compile any following acts in the background so switching between acts has zero pause.
  if (acts.length > 1) {
    for (let i = 1; i < acts.length; i++) {
      void routineCompiler.compile(acts[i].script, actSettings(acts[i])).catch(() => undefined);
    }
  }
}

/** The settings playRoutineAct puts on the stage for an act, for building it before then. */
function actSettings(act: RoutineActSpec): RoutineActSettings {
  return actCompileSettings(act.prop, actCatchWidthCm(act));
}

async function playRoutineAct(act: RoutineActSpec, play = true, fullScript = act.script): Promise<void> {
  const script = act.script;
  if (!script.trim()) return;

  // A camera the viewer has moved by hand stays where they put it: the new schedule would
  // otherwise re-fit it to its view's own framing. A camera line in the script still takes it.
  const keptAim = renderer.isCameraAimed() ? renderer.captureViewFrame() : undefined;
  const savedActs = activeRoutineActs;
  const propSelect = document.querySelector<HTMLSelectElement>("#prop-type")!;
  const routineProp = act.prop;
  // Always dispatch, even when the picker already shows that prop: the scene and
  // the trajectory have their own copy and both have to agree before the tempos
  // for this routine are worked out.
  if (routineProp) {
    propSelect.value = routineProp;
    propSelect.dispatchEvent(new Event("change"));
  }
  activeRoutineActs = savedActs;
  // After the prop change, whose own pattern has another sky. Every act shares the routine's.
  setSky(fullScript);
  // The prop change loads the pattern in the siteswap box, which sets the catch width for
  // that pattern; a routine is set up for its own lines instead, before the build, which is
  // checked at the width it will be juggled at.
  const routineWidth = actCatchWidthCm({ script, prop: currentProp() });
  if (routineWidth !== undefined) {
    applySlider("catch-width", String(routineWidth));
    // Any preset that pattern needed is not the routine's: a line that needs one carries it
    // on its own throws.
    applySlider("release-width", "22");
    applySlider("crossing-spacing", "10");
    applySlider("dwell-adjustment", "0");
    setMillsDepth(undefined);
  }
  // Taken after the prop change, which loads a pattern of its own and would
  // otherwise look like a newer play taking over.
  const token = ++routinePlayToken;

  try {
    let routine = routineCompiler.peek(script);
    if (routine === undefined) {
      // Not compiled yet, so build it in the worker rather than freezing the page
      // here the way a build on this thread would. The wait is long enough to see, so
      // the pattern on the stage is parked for it - nothing to measure a routine that
      // is not built yet against, and nothing to hear - and the middle of the frame
      // says what the wait is for.
      showRoutineMessage("Compiling routine…");
      showCompileOverlay(token);
      setPlaybackState(false);
      try {
        routine = await routineCompiler.compile(script);
      } finally {
        // The overlay comes down as the build lands, before the stage is set up for the
        // routine, so the new routine's first frame is never seen under a "compiling"
        // sign. A build that failed leaves the pattern parked and the message line to
        // say why.
        hideCompileOverlay(token);
      }
      // A newer play, or a pattern, took over while this one was compiling.
      if (token !== routinePlayToken) return;
    }
    const newSchedule = routine.schedule;
    const { regions, totalBeats } = routine;
    activeRoutineEndBeat = totalBeats;
    activeRoutineScript = fullScript;

    activeRoutineLines = regions.map(region => ({
      lineIndex: act.lineMap[region.lineIndex] ?? region.lineIndex,
      startBeat: region.startBeat,
      endBeat: region.endBeat,
      style: region.style,
      ...(region.preferFront ? { preferFront: true as const } : {}),
      ...(region.synchronous ? { synchronous: true as const } : {}),
      tempo: region.tempo,
      patternWidth: region.style === "backcross" ? BACKCROSS_PATTERN_WIDTH_PERCENT : PATTERN_WIDTH_PERCENT,
      location: region.location,
      locationSwitch: region.locationSwitch,
      camera: region.camera,
      cameraSmooth: region.cameraSmooth, cameraSwitch: region.cameraSwitch,
    }));
    // Every venue the routine visits is built now, in the background, so none has to be
    // built at the moment its line (or its turn) arrives.
    const venues = new Set<LocationId>();
    for (const line of activeRoutineLines) {
      if (line.location) venues.add(line.location);
      if (line.locationSwitch) venues.add(line.locationSwitch.location);
    }
    renderer.prepareLocations([...venues]);
    clearRoutineHighlight();
    clearTrickOverlay();
    schedule = newSchedule;
    currentPattern = routine.pattern;
    renderer.setLabelOrder(siteswapLabelOrder([routine.pattern]));
    leaveImportedPlayback();
    // Before the schedule, which takes the renderer's competence for every throw.
    setRoutineCompetence(routineCompetence(script));
    setRoutineLocation(regions[0]?.location);
    renderer.setSchedule(schedule);
    // The camera frames the whole routine on one fit rather than re-fitting each line.
    renderer.setRoutineLines(routineFramingLines());
    // The opening line's own framing, set before the first frame is drawn: setSchedule
    // leaves the look-ahead fit behind, which is wider, and easing in from it was the
    // slight zoom at the very start of playback and of an export. The live loop's first
    // reframe for this line then aims at exactly the same fit, so nothing moves.
    if (regions.length > 0) {
      renderer.reframe(false, {
        start: regions[0].startBeat,
        end: regions[0].endBeat,
        secondsPerBeat: 60 / regions[0].tempo,
      });
    }
    // The first line owns the opening stance too, so the held clubs already wait
    // where that line's throws come from.
    if (regions.length > 0) renderer.setRestingThrowStyle(regions[0].style);
    // Marked as aimed again, so the line changes that follow leave it where it is.
    if (keptAim !== undefined) renderer.applyViewFrame(keptAim, true);
    clock.reset();

    routineTimelineContainer.style.display = "flex";
    routineTimeline.max = totalBeats.toString();
    routineTimeline.value = "0";
    routineLength.textContent = routineLengthLabel(regions, totalBeats);
    renderRoutineTicks();

    scheduleAddressSync();
    setPlaybackState(play);
    const patterns = `${routine.lineCount} pattern${routine.lineCount === 1 ? "" : "s"}`;
    showRoutineMessage(play ? `Playing routine with ${patterns}.` : `Routine with ${patterns} ready at the start.`, "success");
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Error parsing routine.";
    showRoutineMessage(reason, "error");
    // The box may have been edited while the routine compiled; only mark it when it
    // still holds the script that failed.
    if (routineEditor.value === script) showRoutineError(reason);
  }
}

/**
 * The field of view a POV export looks through. Wider than live playback's 90 degrees,
 * because standing inside the pattern wants more of it in frame, but not so wide that the
 * pattern shrinks into the middle of a mostly empty frame.
 */
const EXPORT_POV_FOV = 100;

/**
 * Bits per pixel per frame used to derive the bitrate the encoder is asked for. At 0.1 a 4K60
 * frame is asked for about 50 Mbps and a 1080p60 frame about 12 Mbps, which is what YouTube
 * recommends for each.
 *
 * It is a request, not a quality setting, and it is worth knowing that before reaching for it:
 * Chrome's H.264 encoder runs constant-quality, so the content decides the rate and the request
 * only binds on hard frames. A 1080p60 routine asked for 12.4 Mbps came out at 5.1, and
 * encoding representative content with the request raised from 3 to 60 Mbps delivered the same
 * 1.5 Mbps every time, while incompressible frames tracked the request and overshot it. What
 * does move the delivered rate is the export resolution: the same content at 60 fps delivered
 * 1.6, 3.5 and 5.6 Mbps at 1080p, 1440p and 4K, a steady ~0.012 bits per pixel per frame. So the
 * resolution picker, not this number, is the quality control.
 *
 * The constant still earns its place twice over: mediabunny derives the AVC level from it along
 * with the frame size, and an encoder that does honour a rate deserves a sane number to honour.
 */
const EXPORT_BITS_PER_PIXEL = 0.1;

/**
 * The local date and time now as YYYY-MM-DD_HHMM, put at the start of every video's file name
 * as it is saved, so exports sort by when they were made.
 */
function exportDatePrefix(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/** File name for an export, from the routine the editor has loaded, after the date and time. */
function exportFileName(): string {
  const base = (routineName || routineSelect.value || "routine")
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "_")
    .replace(/^_+|_+$/g, "");
  return `${exportDatePrefix()}_${base.length > 0 ? base : "routine"}.mp4`;
}

/** The export size from the picker: a 16:9 frame either way, long side first. Two views
 * split that same frame down the middle, so the pair is the resolution the picker names - a
 * 4K pair is 3840x2160 in total - while each half is taller than it is wide. */
function exportDimensions(split: boolean): {
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
} {
  const long = Number(exportResolution.value);
  const short = Math.round(long * 9 / 16);
  if (split) {
    const halfWidth = Math.round(long / 2);
    return { width: long, height: short, halfWidth, halfHeight: short };
  }
  const oriented = orientedDimensions(long, exportOrientation.value);
  return { ...oriented, halfWidth: oriented.width, halfHeight: oriented.height };
}

/**
 * A frame from the long-side resolution: 16:9 landscape, or the 9:16 portrait a Short is
 * watched in. Either way it is the same picture turned rather than a crop, which is what
 * both orientation pickers offer.
 */
function orientedDimensions(long: number, orientation: string): { width: number; height: number } {
  const short = Math.round(long * 9 / 16);
  return orientation === "vertical" ? { width: short, height: long } : { width: long, height: short };
}

/**
 * Shows the blocking overlay for a pass. It covers the page so no control can change
 * the prop, style, tempo or camera while frames are being rendered from them.
 */
function showExportOverlay(detail: string): void {
  exportOverlayActive = true;
  syncKeepScreenOn();
  exportProgressFill.style.width = "0%";
  exportVideoPercent.textContent = "0%";
  exportStatus.textContent = detail;
  setExportAudioProgress(undefined);
  exportOverlay.classList.add("is-active");
}

/**
 * The soundtrack's own bar, for a pass whose sound renders alongside its frames: the share
 * rendered so far, or undefined to hide the bar for a pass with no sound.
 */
function setExportAudioProgress(fraction: number | undefined): void {
  exportAudioRow.hidden = fraction === undefined;
  if (fraction === undefined) return;
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  exportAudioFill.style.width = `${percent}%`;
  exportAudioPercent.textContent = percent >= 100 ? "Done" : `${percent}%`;
}

/**
 * The juggling's own sounds - every throw and catch, and the gym's other jugglers - rendered
 * once the frames are done, since where each is heard comes from the frames' cameras.
 * `undefined` hides the bar.
 */
function setExportSoundsProgress(fraction: number | undefined): void {
  exportSoundsRow.hidden = fraction === undefined;
  if (fraction === undefined) return;
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  exportSoundsFill.style.width = `${percent}%`;
  exportSoundsPercent.textContent = percent >= 100 ? "Done" : `${percent}%`;
}

/** A length of time as m:ss, or h:mm:ss from an hour up. */
function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/**
 * The status line under a pass's progress bar: how far into the video it is, against the
 * video's length, then the frame count, how fast frames are rendering, the time left, and the
 * file's size and frame rate.
 */
function exportFrameStatus(frameIndex: number, frameCount: number, frameRate: number, renderStartedAt: number, size: string, timing: ExportTiming): string {
  const elapsedSeconds = (performance.now() - renderStartedAt) / 1000;
  const renderingFps = frameIndex / Math.max(elapsedSeconds, 1e-3);
  const remainingSeconds = Math.ceil((frameCount - frameIndex) / Math.max(renderingFps, 1e-3));
  const frames = Math.max(timing.frames, 1);
  return [
    `${formatClock(frameIndex / frameRate)} / ${formatClock(frameCount / frameRate)} · ${size}`,
    `Frame ${frameIndex} / ~${frameCount} · ${renderingFps.toFixed(1)} fps · ${formatClock(remainingSeconds)} left`,
    `Per frame: scene ${(timing.drawMs / frames).toFixed(1)} ms · GPU + capture ${(timing.encodeMs / frames).toFixed(1)} ms`,
  ].join("\n");
}

/**
 * Where a pass's time goes, per frame. "Scene" is the processor's share: posing everything and
 * issuing the draw calls, plus any compositing. "Graphics card + capture" is taking the frame
 * for the encoder, which first waits for the graphics card to finish drawing it, so it is
 * mostly the card's own render time; the encoder itself keeps up. Shown in the status line,
 * so a slow export says which side to speed up.
 */
type ExportTiming = { frames: number; drawMs: number; encodeMs: number };

function setExportProgress(percent: number, detail: string): void {
  const clamped = Math.min(100, Math.max(0, percent));
  exportProgressFill.style.width = `${clamped}%`;
  exportVideoPercent.textContent = clamped >= 100 ? "Done" : `${Math.floor(clamped)}%`;
  exportStatus.textContent = detail;
}

function hideExportOverlay(): void {
  exportOverlayActive = false;
  syncKeepScreenOn();
  exportOverlay.classList.remove("is-active");
  setExportSoundsProgress(undefined);
}

/**
 * A pass pins each pane's drawing buffer to the frame the file is written at, and that frame
 * is not the shape of the pane it is shown in: filling the pane, a portrait export is
 * stretched wide across the stage for the whole pass. This hands the canvas back its own
 * ratio - the buffer's, which is the file's, so it is always the right one - and centres it
 * in the pane, so what is behind the dialog is the shape being written. Display only: the
 * frames encoded are the canvas's own pixels either way.
 */
function showExportFrameShape(): void {
  stage.classList.add("export-frame");
  stageSecond.classList.add("export-frame");
}

/** Lays the stage out to fill its pane again, the way the live view has it. */
function hideExportFrameShape(): void {
  stage.classList.remove("export-frame");
  stageSecond.classList.remove("export-frame");
}

/**
 * Renders the routine's music on its own and downloads it as a WAV: the same score and
 * instruments as playback and a video export, in the theme and arrangement chosen, at
 * full volume and without the juggling sounds.
 */
async function saveRoutineMusic(): Promise<void> {
  if (exporting) return;
  saveMusicBtn.disabled = true;
  try {
    if (!(await prepareRoutineForExport())) return;
    const lines = activeRoutineLines;
    const endBeat = activeRoutineEndBeat;
    if (!schedule || !lines || lines.length === 0 || endBeat === undefined) {
      message.textContent = "Unable to prepare a routine for its music.";
      message.className = "message error";
      return;
    }
    const regions: FrameRegion[] = lines.map(line => ({
      startBeat: line.startBeat,
      endBeat: Math.min(line.endBeat, endBeat),
      secondsPerBeat: 60 / (line.tempo ?? clock.targetTempo),
    }));
    const theme = jugglingMusic.theme;
    message.textContent = `Rendering the ${MUSIC_THEME_LABELS[theme]} music...`;
    message.className = "message";
    const totalSeconds = regionsDurationSeconds(regions);
    const [{ renderJugglingAudio }, { encodeWav }] = await Promise.all([
      import("./export/audioTrack"),
      import("./export/wavFile"),
    ]);
    const audio = await renderJugglingAudio({
      schedule,
      regions,
      totalSeconds,
      volume: 0,
      music: { theme, volume: 1, phase: jugglingMusic.phase },
    });
    if (!audio) {
      message.textContent = "This routine is too short to have music.";
      message.className = "message error";
      return;
    }
    const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([encodeWav(channels, audio.sampleRate)], { type: "audio/wav" }));
    link.download = exportFileName().replace(/\.mp4$/, `_${theme}.wav`);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    message.textContent = `Saved ${totalSeconds.toFixed(1)} s of ${MUSIC_THEME_LABELS[theme]} music for this routine.`;
    message.className = "message success";
  } finally {
    saveMusicBtn.disabled = false;
  }
}

/**
 * Makes sure the routine in the box is the compiled one an export will render. The
 * Play button already syncs the prop from the script and compiles it in the worker,
 * so an export with nothing loaded - or a box that has changed since the last play -
 * runs that same play first rather than duplicating the setup.
 */
async function prepareRoutineForExport(): Promise<boolean> {
  const script = routineEditor.value;
  if (script.trim().length === 0) {
    message.textContent = "Write a routine script before exporting a video.";
    message.className = "message error";
    return false;
  }
  // A routine that has played on to a later act is not at its start: the stage holds that act.
  if (activeRoutineLines && activeRoutineScript === script && !activeRoutineActs?.index) return true;
  setExportProgress(0, "Compiling routine...");
  await playRoutine(script);
  // playRoutine reports its own reason on the message line when it cannot build.
  return activeRoutineLines !== undefined && activeRoutineScript === script;
}

/** How many drops one act of an exported video shows before it moves on. */
const MAX_EXPORT_DROPS = 3;
/** Room in a take's timeline for the longest pick-up, in seconds. */
const PICKUP_LIMIT_SECONDS = 120;

/**
 * Renders the loaded routine to an H.264/MP4 file with a fixed frame step instead
 * of capturing real time: each frame is one `1 / frameRate` of the routine's own
 * timeline, so the same routine, tempo and view produce the same file. Sound and
 * music are rendered offline against this same timeline.
 */
async function exportRoutineVideo(): Promise<void> {
  if (exporting) return;
  // The encoders first: a page without WebCodecs (see exportSupport.ts) fails at its first
  // frame, so what is actually wrong is worth saying before a compile and an overlay.
  const support = encoderSupport();
  const blocked = videoExportBlockedReason(support);
  if (blocked !== undefined) {
    message.textContent = blocked;
    message.className = "message error";
    return;
  }
  exporting = true;
  // A drop in the video starts another attempt; the next export has to show the same run again.
  const attemptBefore = renderer.attempt;
  // The pass drives the camera itself: a stage move under way lets go of it first.
  stopLiveSmoothMove();
  exportCancelled = false;
  exportAbort?.abort();
  const passAbort = new AbortController();
  exportAbort = passAbort;
  exportCancelBtn.disabled = false;
  exportVideoBtn.disabled = true;
  // A second view turns the pass into two renders per frame, drawn into one frame: side by
  // side in landscape, stacked in portrait. Without one, everything below is a single view.
  const secondView = secondViewSelect.value as CameraView | "";
  const splitRendererForExport = secondView === "" ? undefined : secondRenderer;
  const split = splitRendererForExport !== undefined;
  if (splitRendererForExport !== undefined) splitRendererForExport.setCameraView(secondView as CameraView);
  const { width, height, halfWidth, halfHeight } = exportDimensions(split);
  const frameRate = 60;
  const bitrate = Math.round(width * height * frameRate * EXPORT_BITS_PER_PIXEL);
  // POV and orbit advance on wall-clock time, which an encoder's own backpressure
  // would stretch differently on every run. Render the pass from a beat-driven view
  // and put the user's view back afterwards.
  const cameraChoice = exportCamera.value;
  const previousView = renderer.getCameraView();
  const requested: CameraView | "auto" = cameraChoice === "current"
    ? previousView
    : cameraChoice === "auto"
      ? "auto"
      : (cameraChoice as CameraView);
  // Every view is reproducible in a pass now, POV included: its eye is smoothed against
  // the beat rather than the wall clock. An Auto shot edit opens on the wide view.
  const exportView: CameraView = requested === "auto" ? "wide" : requested;
  const previousFirstPersonFov = renderer.getFirstPersonFov();
  // A POV pass looks through the wider export lens, unless it is the stage's own view and the
  // viewer has zoomed it with the wheel: then the file keeps that zoom.
  const previousPovFov = renderer.getPovFov();
  if (exportView === "first-person" && !(cameraChoice === "current" && previousPovFov !== undefined)) {
    renderer.setFirstPersonFov(EXPORT_POV_FOV);
    renderer.setPovFov(undefined);
  }
  // A "current view" pass is made from the angle, zoom and pan the stage is actually at. A
  // static view's name does not follow a hand orbit, a wheel zoom or a pan, so that camera is
  // read off the stage - relative to the fit, so each routine line and the file's own frame
  // shape keep the pattern where the stage had it - rather than taken from the view's name;
  // Orbit, Drone and POV move on their own and keep their own motion, which is what keeps a
  // pass reproducible. Cleared at the end, so the view buttons frame the way they always have.
  const stageAdjustment = cameraChoice === "current" && renderer.isStaticCameraView(previousView)
    ? renderer.captureViewAdjustment()
    : undefined;
  const stageWasAimed = renderer.isCameraAimed();
  renderer.setViewAdjustment(stageAdjustment);
  const previousPatternScale = patternScaleSlider.value;
  /** Whether a camera line in the script cut the pass to a camera of its own. */
  let scriptCamerasUsed = false;
  /** Whether the pass moved the stage on from the routine's first act. */
  let leftFirstAct = false;
  // The line the routine restarts on, kept for the camera to settle on afterwards.
  let openingFraming: { start: number; end: number; secondsPerBeat: number } | undefined;
  showExportOverlay(`Preparing ${width}x${height}...`);
  let writer: VideoFileWriter | undefined;
  try {
    // The box may hold a script that was never played, or one that has changed since
    // the last play, so the same play runs first and the export renders what is typed.
    if (!(await prepareRoutineForExport())) return;
    // A Cancel during the compile has nothing to unwind yet.
    if (exportCancelled) {
      message.textContent = "Export cancelled.";
      message.className = "message";
      return;
    }
    const actSpecs = activeRoutineActs?.acts ?? splitRoutineActs(routineEditor.value, currentProp());
    // Compile all acts upfront (act 0 is already compiled by prepareRoutineForExport).
    interface ExportAct {
      spec: RoutineActSpec;
      schedule: Schedule;
      /** The act's pattern, which orders its label colours. */
      pattern: ParsedSiteswap;
      lines: NonNullable<typeof activeRoutineLines>;
      endBeat: number;
      regions: FrameRegion[];
      totalSeconds: number;
      walkRegions: FrameRegion[];
      passEndBeat: number;
      autoShots: ReturnType<typeof buildShotListV2> | undefined;
      /** The cuts the routine's own camera lines ask for, which win over the export's camera. */
      scriptCuts: ReturnType<typeof buildScriptCameraCuts>;
    }
    /** One run at an act: up to a drop and its pick-up, or to the act's end. */
    interface ExportTake {
      actIndex: number;
      frames: number;
      /** The environment clock at its first frame, in seconds from the video's start. */
      clockStart: number;
      /** Where the props fell, for a take that ends in a pick-up. */
      drop?: { beat: number; balls: Map<number, { dropBeat: number }> };
      /** The act's lines in time, the last stretched to cover a pick-up that outlasts them. */
      regions: FrameRegion[];
      handPlaces: HandPlaceSample[];
      /** The gym's other jugglers as each frame's camera heard them, mixed in after the frames. */
      backgroundSounds: TimedPlacedSound[];
    }
    const takes: ExportTake[] = [];
    const exportActs: ExportAct[] = [];
    for (let actIdx = 0; actIdx < actSpecs.length; actIdx++) {
      const spec = actSpecs[actIdx];
      let actSchedule: Schedule;
      let actPattern: ParsedSiteswap;
      let actLines: NonNullable<typeof activeRoutineLines>;
      let actEndBeat: number;
      if (actIdx === 0 && schedule && currentPattern && activeRoutineLines && activeRoutineEndBeat !== undefined) {
        actSchedule = schedule;
        actPattern = currentPattern;
        actLines = activeRoutineLines;
        actEndBeat = activeRoutineEndBeat;
      } else {
        const compiled = await routineCompiler.compile(spec.script, actSettings(spec));
        if (exportCancelled) {
          message.textContent = "Export cancelled.";
          message.className = "message";
          return;
        }
        actSchedule = compiled.schedule;
        actPattern = compiled.pattern;
        actEndBeat = compiled.totalBeats;
        actLines = compiled.regions.map(region => ({
          lineIndex: spec.lineMap[region.lineIndex] ?? region.lineIndex,
          startBeat: region.startBeat,
          endBeat: region.endBeat,
          style: region.style,
          ...(region.preferFront ? { preferFront: true as const } : {}),
          ...(region.synchronous ? { synchronous: true as const } : {}),
          tempo: region.tempo,
          patternWidth: region.style === "backcross" ? BACKCROSS_PATTERN_WIDTH_PERCENT : PATTERN_WIDTH_PERCENT,
          location: region.location,
          locationSwitch: region.locationSwitch,
          camera: region.camera,
          cameraSmooth: region.cameraSmooth, cameraSwitch: region.cameraSwitch,
        }));
      }
      const actRegions: FrameRegion[] = actLines.map(line => ({
        startBeat: line.startBeat,
        endBeat: Math.min(line.endBeat, actEndBeat),
        secondsPerBeat: 60 / (line.tempo ?? clock.targetTempo),
      }));
      const actTotalSeconds = regionsDurationSeconds(actRegions);
      const isLastAct = actIdx === actSpecs.length - 1;
      const tailSec = isLastAct ? SIGN_OFF_SECONDS : 0.35;
      const actTailBeats = actRegions.length === 0 ? 0 : tailSec / actRegions[actRegions.length - 1].secondsPerBeat;
      const actWalkRegions = withSignOffTail(actRegions, actTailBeats);
      const actPassEndBeat = actEndBeat + actTailBeats;
      exportActs.push({
        spec,
        schedule: actSchedule,
        pattern: actPattern,
        lines: actLines,
        endBeat: actEndBeat,
        regions: actRegions,
        totalSeconds: actTotalSeconds,
        walkRegions: actWalkRegions,
        passEndBeat: actPassEndBeat,
        autoShots: requested === "auto"
          ? buildShotListV2({
            regions: actRegions,
            totalBeats: actEndBeat,
            turns: scheduledTurns(actSchedule).map(turn => ({ launchStartBeat: turn.launchStartBeat, catchEndBeat: turn.resumeBeat + turn.ballCount })),
            locationAt: beat => {
              const line = actLines.find(candidate => beat >= candidate.startBeat && beat < candidate.endBeat) ?? actLines[actLines.length - 1];
              return (line ? routineLineLocation(line, beat) : undefined) ?? locationBeforeRoutine ?? renderer.getLocation();
            },
            styleAt: beat => {
              const line = actLines.find(candidate => beat >= candidate.startBeat && beat < candidate.endBeat) ?? actLines[actLines.length - 1];
              return line?.style;
            },
            preferFrontAt: beat => {
              const line = actLines.find(candidate => beat >= candidate.startBeat && beat < candidate.endBeat) ?? actLines[actLines.length - 1];
              return line?.preferFront === true;
            },
            synchronousAt: beat => {
              const line = actLines.find(candidate => beat >= candidate.startBeat && beat < candidate.endBeat) ?? actLines[actLines.length - 1];
              return line?.synchronous === true;
            },
            seed: seedFromScript(spec.script) + actIdx * 31,
          })
          : undefined,
        scriptCuts: useScriptCamerasToggle.checked
          ? buildScriptCameraCuts(
            actLines,
            scheduledTurns(actSchedule).map(turn => ({ launchStartBeat: turn.launchStartBeat, catchEndBeat: turn.resumeBeat + turn.ballCount })),
            actSchedule.events.map(event => event.catchBeat).filter(Number.isFinite).sort((a, b) => a - b),
            smoothCatchesEachSide(actSchedule.ballCount),
          )
          : [],
      });
    }
    if (exportActs.length === 0 || exportActs[0].lines.length === 0) {
      message.textContent = "Unable to prepare a routine to export.";
      message.className = "message error";
      return;
    }
    const fallbackSecondsPerBeat = 60 / clock.targetTempo;
    let frameCount = Math.max(
      1,
      exportActs.reduce((sum, act, idx) => {
        const tailSec = idx === exportActs.length - 1 ? SIGN_OFF_SECONDS : 0.35;
        return sum + Math.ceil((act.totalSeconds + tailSec) * frameRate);
      }, 0),
    );
    const firstRegions = exportActs[0].regions;
    openingFraming = firstRegions.length > 0
      ? {
          start: firstRegions[0].startBeat,
          end: firstRegions[0].endBeat,
          secondsPerBeat: firstRegions[0].secondsPerBeat,
        }
      : undefined;

    setPlaybackState(false);
    applyCameraView(exportView);
    if (exportView === "first-person" && cameraChoice === "current") renderer.setPovFov(previousPovFov);
    clock.reset();
    renderer.beginExport(halfWidth, halfHeight);
    // The file's labels and paths are its own choice, not the stage's; both go back at the end.
    renderer.setLabelsVisible(exportLabelsToggle.checked);
    renderer.setPathsVisible(exportPathsToggle.checked, PATH_MODES[pathMode] === "Remaining");
    showExportFrameShape();

    const soundWanted = jugglingAudio.enabled || jugglingMusic.enabled || ambience.volume > 0;
    const soundUnavailable = soundWanted && !support.audio;
    const [{ hardwareEncoderAvailable, VideoFileWriter }, audioTrackModule] = await Promise.all([
      import("./export/videoFile"),
      soundWanted && support.audio ? import("./export/audioTrack") : Promise.resolve(undefined),
    ]);
    let audio: AudioBuffer | undefined;
    /** The music and the place's own sound for one run at an act, which a drop cuts short. */
    const renderBaseTrack = (
      act: ExportAct, regions: FrameRegion[], totalSeconds: number, clockStart: number,
      dropBeat: number | undefined, onProgress: (fraction: number) => void,
    ) => {
      const reached = (beat: number) => dropBeat === undefined || beat <= dropBeat;
      return audioTrackModule!.renderJugglingAudio({
        schedule: act.schedule,
        regions,
        totalSeconds,
        volume: 0,
        music: jugglingMusic.enabled ? { theme: jugglingMusic.theme, volume: jugglingMusic.volume, phase: jugglingMusic.phase } : undefined,
        ambience: ambience.volume > 0
          ? {
            volume: ambience.volume,
            // A drop keeps the juggler in the place it happened, whatever the script had next.
            timeline: ambienceTimeline(act.lines.filter(line => reached(line.startBeat)).map(line =>
              line.locationSwitch && !reached(line.locationSwitch.beat) ? { ...line, locationSwitch: undefined } : line),
            locationBeforeRoutine ?? renderer.getLocation(), beat => secondsAtBeat(beat, regions)),
            applause: applauseCues(scheduledTurns(act.schedule).filter(turn => reached(applauseBeat(turn))),
              dropBeat === undefined ? act.endBeat : undefined, beat => secondsAtBeat(beat, regions)),
            // The waves are drawn on the environment clock, which carries on across acts and takes.
            waves: waveCrashCues(totalSeconds, clockStart),
          }
          : undefined,
        onProgress,
        signal: passAbort.signal,
      });
    };
    // As long as the picture, which runs on past the last catch for the trick list to finish.
    const pictureSeconds = (act: ExportAct) => Math.ceil(regionsDurationSeconds(act.walkRegions) * frameRate - 1e-6) / frameRate;
    const audioPending = soundWanted && support.audio && audioTrackModule
      ? Promise.all(exportActs.map((act, idx) => renderBaseTrack(act, act.regions, pictureSeconds(act),
        exportActs.slice(0, idx).reduce((sum, earlier) => sum + regionsDurationSeconds(earlier.walkRegions), 0), undefined,
        fraction => {
          if (!passAbort.signal.aborted) setExportAudioProgress((idx + fraction) / exportActs.length);
        })))
      : undefined;
    if (audioPending) {
      setExportAudioProgress(0);
      audioPending.catch(() => undefined);
    }

    if (exportCancelled) {
      message.textContent = "Export cancelled.";
      message.className = "message";
      return;
    }

    const burnIn = burnInToggle.checked;
    let composite: HTMLCanvasElement | undefined;
    let compositeContext: CanvasRenderingContext2D | undefined;
    if (splitRendererForExport !== undefined || burnIn) {
      composite = document.createElement("canvas");
      composite.width = width;
      composite.height = height;
      compositeContext = composite.getContext("2d") ?? undefined;
    }

    const hardware = await hardwareEncoderAvailable(width, height, frameRate, bitrate);
    writer = new VideoFileWriter(composite ?? renderer.getCanvas(), {
      width, height, frameRate, bitrate, audioLater: audioPending !== undefined, hardware,
    });
    await writer.start();

    let frameIndex = 0;
    const renderStartedAt = performance.now();
    const overlayMeasure = compositeContext === undefined ? undefined : contextMeasure(compositeContext);
    const framePortrait = height > width;
    const overlayTargets: { geometry: OverlayGeometry; offsetX: number }[] = burnIn
      ? split
        ? [
            { geometry: { width: halfWidth, height, portrait: framePortrait }, offsetX: 0 },
            { geometry: { width: halfWidth, height, portrait: framePortrait }, offsetX: halfWidth },
          ]
        : [{ geometry: { width, height, portrait: framePortrait }, offsetX: 0 }]
      : [];
    let overlayKey: string | undefined;
    let overlayLayouts: OverlayLayout[] = [];
    const drawOverlay = (context: CanvasRenderingContext2D, currentBeat: number, opacity: number, secondsSince: (beat: number) => number): void => {
      if (overlayMeasure === undefined) return;
      const entries = routineTrickEntries(currentBeat);
      const signature = entries.map(entry => `${entry.lineIndex}:${entry.played}:${entry.done}`).join("|");
      const key = `${signature}|${overlayTargets.map(target => target.geometry.width).join(",")}`;
      if (key !== overlayKey) {
        overlayKey = key;
        const terms = burnInTerms(entries);
        overlayLayouts = overlayTargets.map(target => layoutTrickList(terms, target.geometry, overlayMeasure));
      }
      const dropped = renderer.getDroppedBalls().size > 0;
      overlayTargets.forEach((target, index) => {
        context.save();
        context.translate(target.offsetX, 0);
        drawTrickList(context, overlayLayouts[index], dropped, opacity, secondsSince);
        drawCatchCount(context, liveCatchCount, target.geometry);
        context.restore();
      });
    };
    liveCatchCount = 0;

    const timing: ExportTiming = { frames: 0, drawMs: 0, encodeMs: 0 };
    const propSelect = document.querySelector<HTMLSelectElement>("#prop-type")!;
    for (let actIdx = 0; actIdx < exportActs.length; actIdx++) {
      const act = exportActs[actIdx];
      const isLastAct = actIdx === exportActs.length - 1;
      // Configure renderer for this act's prop, width, competence, and schedule.
      if (actIdx > 0) leftFirstAct = true;
      if (actIdx > 0 || propSelect.value !== act.spec.prop) {
        propSelect.value = act.spec.prop;
        renderer.setPropType(act.spec.prop);
      }
      const actWidth = actCatchWidthCm(act.spec);
      if (actWidth !== undefined) applySlider("catch-width", String(actWidth));
      setRoutineCompetence(routineCompetence(act.spec.script));
      activeRoutineLines = act.lines;
      activeRoutineEndBeat = act.endBeat;
      schedule = act.schedule;
      renderer.setLabelOrder(siteswapLabelOrder([act.pattern]));
      let drops = 0;
      let startOver: boolean;
      do {
        renderer.setSchedule(act.schedule);
        // setSchedule clears the routine-wide fit; without it every line re-fits and the camera
        // zooms in and out at each line change, as live playback does not.
        renderer.setRoutineLines(routineFramingLines());
        // A later act or take starts again at beat 0, which would restart the scenery's clock; carry
        // it on one frame past the last frame drawn instead.
        if (frameIndex > 0) renderer.continueEnvironmentClock(1 / frameRate);
        // A script camera's angle from the act before does not carry into this one's opening.
        renderer.setViewAdjustment(stageAdjustment);
        applyCameraView(exportView);
        if (act.autoShots !== undefined) applyShotAngle(act.autoShots[0].angle);
        if (exportView === "first-person" && cameraChoice === "current") renderer.setPovFov(previousPovFov);
        overlayKey = undefined;

        let beat = 0;
        let shotIndex = 0;
        let scriptIndex = -1;
        /** A smooth camera move under way: from one frame to the other over its beats. */
        let smoothMove: (SmoothMove & { startBeat: number; endBeat: number; lastBeat?: number }) | undefined;
        /** The angle the script's camera lines hold at this beat; undefined leaves the export's own. */
        const scriptAngle = () => scriptIndex < 0 ? undefined : act.scriptCuts[scriptIndex].angle;
        let activeLine: (typeof act.lines)[number] | undefined;
        const take: ExportTake = {
          actIndex: actIdx, frames: 0, clockStart: frameIndex / frameRate,
          regions: act.walkRegions, handPlaces: [], backgroundSounds: [],
        };
        const takeStartFrame = frameIndex;
        takes.push(take);
        exportPickupComplete = false;

        // After a drop the take runs on until everything is picked up, past the routine's end if need be.
        while (!exportPickupComplete && (take.drop !== undefined || beat < act.passEndBeat)) {
          const frameStartedAt = performance.now();
          if (exportCancelled) {
            await writer.cancel();
            message.textContent = "Export cancelled.";
            message.className = "message";
            return;
          }
          const regionIndex = take.regions.findIndex(candidate => beat >= candidate.startBeat && beat < candidate.endBeat);
          if (regionIndex === -1) break;
          const region = act.regions[regionIndex];
          const line = act.lines[regionIndex];
          let scriptCut = false;
          // From a drop on the script stands still: no new line, place or camera until the next take.
          const fallen = take.drop !== undefined;
          while (!fallen && scriptIndex + 1 < act.scriptCuts.length && beat >= act.scriptCuts[scriptIndex + 1].startBeat) {
            scriptIndex += 1;
            scriptCut = true;
          }
          // While a camera line holds, the export's own edit keeps its place but is not shown.
          let cutNow = false;
          while (!fallen && act.autoShots !== undefined
            && shotIndex + 1 < act.autoShots.length
            && beat >= act.autoShots[shotIndex + 1].startBeat) {
            shotIndex += 1;
            if (scriptAngle() === undefined) {
              applyShotAngle(act.autoShots[shotIndex].angle);
              cutNow = true;
            }
          }
          if (scriptCut) {
            scriptCamerasUsed = true;
            cutNow = true;
            // A smooth move starts from wherever the camera is, a move already under way included,
            // if that camera is one that holds still: a moving one (orbit, POV, drone) cuts.
            const cut = act.scriptCuts[scriptIndex];
            const from = cut.endBeat !== undefined && renderer.isStaticCameraView(renderer.getCameraView())
              ? renderer.captureViewFrame()
              : undefined;
            if (smoothMove !== undefined) {
              renderer.releaseViewFrame();
              smoothMove = undefined;
            }
            const angle = scriptAngle();
            if (angle !== undefined) {
              applyShotAngle(angle);
            } else if (act.autoShots !== undefined) {
              applyShotAngle(act.autoShots[shotIndex].angle);
            } else {
              // Back to the export's own fixed camera.
              renderer.setViewAdjustment(stageAdjustment);
              applyCameraView(exportView);
              renderer.reframe(false);
            }
            // The camera is now on the new angle, where the move ends: it goes back to where it was
            // and travels there over the move's catches.
            if (from !== undefined && cut.endBeat !== undefined && renderer.isStaticCameraView(renderer.getCameraView())) {
              smoothMove = { from, startBeat: cut.startBeat, endBeat: cut.endBeat };
              renderer.holdViewFrame(from);
            }
          }
          if (!fallen && line !== activeLine) {
            const firstLine = activeLine === undefined;
            activeLine = line;
            clock.tempo = 60 / region.secondsPerBeat;
            clock.beat = beat;
            renderer.setRestingThrowStyle(line.style);
            if (line.patternWidth !== undefined) applySlider("pattern-scale", String(line.patternWidth));
            setRoutineLocation(routineLineLocation(line, beat));
            // Ease on a line that does not cut to a new camera angle.
            renderer.reframe(!firstLine && !cutNow, { start: region.startBeat, end: region.endBeat, secondsPerBeat: region.secondsPerBeat });
          }
          if (!fallen) followRoutineLocationSwitch(line, beat);
          // Held last, so neither a line's own re-fit nor a turn's zoom moves the camera mid-move.
          if (smoothMove !== undefined) {
            if (beat >= smoothMove.endBeat) {
              renderer.releaseViewFrame();
              // Any of the heading's ease still to run finishes as a line's re-fit does.
              renderer.reframe(true);
              smoothMove = undefined;
            } else {
              const progress = (beat - smoothMove.startBeat) / (smoothMove.endBeat - smoothMove.startBeat);
              const deltaSeconds = smoothMove.lastBeat === undefined ? 0 : (beat - smoothMove.lastBeat) * region.secondsPerBeat;
              smoothMove.lastBeat = beat;
              holdSmoothMove(smoothMove, progress, deltaSeconds);
            }
          }
          renderer.render(beat, region.secondsPerBeat);
          const down = renderer.getDroppedBalls();
          // More can come down after the first.
          for (const [id, { dropBeat }] of down) take.drop?.balls.set(id, { dropBeat });
          if (take.drop === undefined && down.size > 0) {
            take.drop = { beat, balls: new Map([...down].map(([id, { dropBeat }]) => [id, { dropBeat }])) };
            take.regions = withSignOffTail(act.regions, PICKUP_LIMIT_SECONDS / act.regions[act.regions.length - 1].secondsPerBeat);
          }
          take.handPlaces.push({ seconds: secondsAtBeat(beat, take.regions), left: renderer.handSoundPlace("left"), right: renderer.handSoundPlace("right") });
          for (const sound of renderer.takeBackgroundSounds()) {
            take.backgroundSounds.push({ ...sound, time: secondsAtBeat(beat, take.regions) });
          }
          if (composite !== undefined && compositeContext !== undefined) {
            compositeContext.drawImage(renderer.getCanvas(), 0, 0);
            if (splitRendererForExport !== undefined) {
              compositeContext.drawImage(splitRendererForExport.getCanvas(), halfWidth, 0);
              compositeContext.fillStyle = "#0a1524";
              compositeContext.fillRect(halfWidth - 1, 0, 2, height);
            }
            if (burnIn) {
              const elapsedInTail = isLastAct && take.drop === undefined ? Math.max(0, secondsAtBeat(beat, take.regions) - act.totalSeconds) : 0;
              const frameSeconds = secondsAtBeat(beat, take.regions);
              drawOverlay(compositeContext, take.drop?.beat ?? beat, signOffOpacity(elapsedInTail),
                landedBeat => frameSeconds - secondsAtBeat(landedBeat, take.regions));
            }
          }
          const drawnAt = performance.now();
          await writer.addFrame(frameIndex);
          timing.frames += 1;
          timing.drawMs += drawnAt - frameStartedAt;
          timing.encodeMs += performance.now() - drawnAt;
          frameIndex += 1;
          if (frameIndex % 15 === 0) {
            setExportProgress(
              (frameIndex / frameCount) * 100,
              exportFrameStatus(frameIndex, frameCount, frameRate, renderStartedAt, `${width}x${height} at ${frameRate} fps`, timing),
            );
          }
          beat += frameBeatStep(beat, take.regions, fallbackSecondsPerBeat, frameRate);
        }
        take.frames = frameIndex - takeStartFrame;
        if (smoothMove !== undefined) renderer.releaseViewFrame();
        // Everything picked up, the act starts again from the hands, as it does on the stage. A
        // low skill might never get through it, so after a few drops the video moves on.
        if (take.drop !== undefined) {
          drops += 1;
          take.regions = withSignOffTail(act.regions, beat - act.endBeat);
        }
        startOver = exportPickupComplete && drops < MAX_EXPORT_DROPS;
        if (startOver) frameCount += take.frames;
      } while (startOver);
    }

    if (audioPending) {
      setExportProgress(100, "Waiting for the music and ambient sound...");
      const baseTracks = await audioPending;
      if (exportCancelled) {
        await writer.cancel();
        message.textContent = "Export cancelled.";
        message.className = "message";
        return;
      }
      const mixedTracks: (AudioBuffer | undefined)[] = [];
      const withJugglingSound = jugglingAudio.enabled && jugglingAudio.volume > 0;
      if (withJugglingSound) {
        setExportProgress(100, "Rendering the throws and catches...");
        setExportSoundsProgress(0);
      }
      const firstDrop = takes.findIndex(take => take.drop !== undefined);
      for (let i = 0; i < takes.length; i++) {
        if (exportCancelled) {
          await writer.cancel();
          message.textContent = "Export cancelled.";
          message.className = "message";
          return;
        }
        const take = takes[i];
        const act = exportActs[take.actIndex];
        const takeSeconds = take.frames / frameRate;
        // The tracks made alongside the frames expect no drops, so they fit only up to the first.
        let track = firstDrop < 0 || i < firstDrop
          ? baseTracks[take.actIndex]
          : await renderBaseTrack(act, take.drop === undefined ? act.regions : take.regions, takeSeconds, take.clockStart, take.drop?.beat,
            fraction => { if (!passAbort.signal.aborted) setExportAudioProgress((i + fraction) / takes.length); });
        if (withJugglingSound) {
          // Each take's share of the bar: its own throws and catches, then the gym's other jugglers.
          const progress = (part: number) => (fraction: number) => {
            if (!passAbort.signal.aborted) setExportSoundsProgress((i + (part + fraction) / 2) / takes.length);
          };
          const impacts = await audioTrackModule!.renderJugglingAudio({
            schedule: act.schedule,
            regions: take.drop === undefined ? act.regions : take.regions,
            totalSeconds: takeSeconds,
            droppedBalls: take.drop?.balls,
            volume: jugglingAudio.volume,
            handPlace: (hand, seconds) => audioTrackModule!.placeFromFrames(take.handPlaces, hand, seconds),
            hrtf: jugglingAudio.hrtf,
            onProgress: progress(0),
            signal: passAbort.signal,
          });
          if (exportCancelled) {
            await writer.cancel();
            message.textContent = "Export cancelled.";
            message.className = "message";
            return;
          }
          track = audioTrackModule!.mixAudioBuffers(track, impacts);
          if (take.backgroundSounds.length > 0) setExportProgress(100, "Rendering the other jugglers' sounds...");
          track = audioTrackModule!.mixAudioBuffers(track, await audioTrackModule!.renderBackgroundAudio(take.backgroundSounds, takeSeconds, jugglingAudio.volume, undefined, progress(1), passAbort.signal));
          if (exportCancelled) {
            await writer.cancel();
            message.textContent = "Export cancelled.";
            message.className = "message";
            return;
          }
          setExportSoundsProgress((i + 1) / takes.length);
        }
        mixedTracks.push(track);
      }
      audio = audioTrackModule!.concatAudioBuffers(mixedTracks, takes.map(take => take.frames / frameRate));
      if (audio) {
        setExportProgress(100, "Adding the soundtrack to the video...");
        await writer.addAudio(audio);
      }
    }
    if (exportCancelled) {
      await writer.cancel();
      message.textContent = "Export cancelled.";
      message.className = "message";
      return;
    }
    setExportProgress(100, "Writing the MP4 file...");
    const result = await writer.finish();
    if (result.blob !== undefined) {
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = exportFileName();
      link.click();
      URL.revokeObjectURL(url);
    }
    const soundNote = soundUnavailable
      ? " (silent: this browser cannot encode audio)"
      : audio === undefined
        ? " (sound and music are off)"
        : ` with ${[
          jugglingAudio.enabled ? "juggling sound" : undefined,
          jugglingMusic.enabled ? "music" : undefined,
          ambience.volume > 0 ? "ambient sound" : undefined,
        ].filter(part => part !== undefined).join(" and ")}`;
    const totalShots = exportActs.reduce((sum, act) => sum + (act.autoShots?.length ?? 0), 0);
    const scriptCutCount = exportActs.reduce((sum, act) => sum + act.scriptCuts.length, 0);
    const viewNote = (requested !== "auto" ? "" : ` - ${totalShots} shots`)
      + (scriptCutCount === 0 ? "" : ` - ${scriptCutCount} camera ${scriptCutCount === 1 ? "cut" : "cuts"} from the script`);
    const dropCount = takes.filter(take => take.drop !== undefined).length;
    const dropNote = dropCount === 0 ? "" : ` - ${dropCount} ${dropCount === 1 ? "drop" : "drops"}`;
    message.textContent = `Exported ${frameIndex} frames - ${width}x${height} - ${frameRate} fps - ${(result.bytes / 1048576).toFixed(1)} MB${soundNote}${viewNote}${dropNote}${encoderNote(hardware)}`;
    message.className = "message success";
  } catch (err) {
    await writer?.cancel();
    message.textContent = err instanceof Error ? `Export failed: ${err.message}` : "Export failed.";
    message.className = "message error";
  } finally {
    passAbort.abort();
    if (exportAbort === passAbort) exportAbort = undefined;
    writer?.close();
    hideExportOverlay();
    hideExportFrameShape();
    renderer.endExport();
    renderer.setLabelsVisible(labelsVisible);
    renderer.setPathsVisible(pathMode !== 0, PATH_MODES[pathMode] === "Remaining");
    // An Auto shot edit leaves its last angle laid over the view; the stage goes back to the plain view.
    if (requested === "auto") renderer.setViewAdjustment(undefined);
    // So does a camera line's angle; a "current view" pass goes back to the stage's own.
    else if (scriptCamerasUsed) renderer.setViewAdjustment(stageAdjustment);
    if (renderer.getCameraView() !== previousView) applyCameraView(previousView);
    if (renderer.getFirstPersonFov() !== previousFirstPersonFov) {
      renderer.setFirstPersonFov(previousFirstPersonFov);
    }
    renderer.setPovFov(previousPovFov);
    applySlider("pattern-scale", previousPatternScale);
    exporting = false;
    renderer.attempt = attemptBefore;
    exportVideoBtn.disabled = false;
    // The live loop only re-frames, re-stances and re-times when the active line changes,
    // so forgetting the line makes the next frame re-apply the one that is actually
    // playing rather than keeping the last line's stance and tempo.
    lastHighlightedLine = -1;
    // The pass put the stage's own view back, so the script's cameras start over from it.
    liveScriptCuts = undefined;
    // Back to the top, the way pressing Play after a reload starts the routine.
    clock.reset();
    previousAudioBeat = 0;
    setPlaybackState(false);
    // Playback is left paused, so the clock's beat never advances and a camera ease can
    // never finish: deltaSeconds stays zero, and so does the damping alpha it feeds. Any
    // ease the pass left behind then freezes the camera wherever it happened to be - a fit
    // belonging to the routine's last line, or a shot's angle caught mid-dolly - and
    // nothing in the app clears it short of a reload. Settling the framing without an ease
    // puts the camera straight onto the line that is about to play.
    if (openingFraming) renderer.reframe(false, openingFraming);
    // Every reframe above was made with the stage's own adjustment if this pass carried one,
    // so the stage is left as it was set up; the view buttons are freed again. A camera the
    // viewer had aimed is marked as theirs again, so the next line does not re-frame it away.
    if (stageAdjustment && stageWasAimed) renderer.applyViewFrame(renderer.captureViewFrame(), true);
    renderer.setViewAdjustment(undefined);
    if (leftFirstAct) {
      // The stage is on the routine's last act. Park it back on the first, which is where Play
      // and the next export start from, and leave the export's own message up.
      const { textContent, className } = message;
      await playRoutine(routineEditor.value, false);
      message.textContent = textContent;
      message.className = className;
    }
    requestAnimationFrame(animate);
  }
}

exportVideoBtn.addEventListener("click", () => { void exportRoutineVideo(); });

/**
 * File name for a catalogue video, from the pattern's name and the shape it was rendered
 * in, after the date and time: a portrait file is the Short, a landscape one says so.
 */
function exportShortFileName(name: string, orientation: string): string {
  const base = name.trim().replace(/[^a-z0-9._-]+/gi, "_").replace(/^_+|_+$/g, "");
  return `${exportDatePrefix()}_${base.length > 0 ? base : "jugglinglab"}_${orientation === "vertical" ? "short" : "landscape"}.mp4`;
}

/**
 * Renders the loaded Juggling Lab pattern to a video of its own: portrait for a Short,
 * landscape for a pattern that reads wide, through the camera the picker names rather
 * than the view on the stage. The clip is a loop with no end of its own, so the file's
 * length is whole loops that reach the duration picker's target: the pass ends where the
 * pattern restarts, which lets a player repeat the file without a jump, and it runs just
 * over the target rather than just under it. The catalogue plays at source timing - one
 * beat a second - so a single constant-tempo region covers the whole file. Its soundtrack is
 * the clip's own catches, throws and bounces, each heard from where that frame's camera was.
 */
async function exportCatalogueShort(): Promise<void> {
  const entry = activeLibraryEntry;
  const clip = activeLibraryClip;
  if (exporting || entry === undefined || clip === undefined) return;
  // A page without WebCodecs cannot encode a frame.
  const support = encoderSupport();
  const blocked = videoExportBlockedReason(support);
  if (blocked !== undefined) {
    message.textContent = blocked;
    message.className = "message error";
    return;
  }
  exporting = true;
  exportCancelled = false;
  exportAbort?.abort();
  const passAbort = new AbortController();
  exportAbort = passAbort;
  exportCancelBtn.disabled = false;
  exportShortBtn.disabled = true;
  const orientation = shortOrientation.value;
  const { width, height } = orientedDimensions(Number(shortResolution.value), orientation);
  // Whole colour cycles that reach the target, written on a grid of whole frames per cycle:
  // the file is then an exact number of cycles, so a player repeating it has nothing to
  // correct. The frame rate is the grid's own, which is why the pass reports the rate it used.
  const length = shortLength(clip, Number(shortDuration.value));
  const grid = shortFrame(length);
  const frameRate = grid.frameRate;
  const bitrate = Math.round(width * height * frameRate * EXPORT_BITS_PER_PIXEL);
  const secondsPerBeat = 1;
  const frameCount = grid.frameCount;
  const previousView = renderer.getCameraView();
  const wasPlaying = clock.playing;
  // The picker owns the camera for the file, independently of the view on the stage:
  // "current view" is what the stage shows, and a named view is the fit that view gives
  // this pattern. A moving camera is rendered frame by frame like any other, so an orbit,
  // a drone flight or POV comes out as exact as a fixed view.
  const cameraChoice = shortCamera.value;
  const exportView: CameraView = cameraChoice === "current" ? previousView : cameraChoice as CameraView;
  // A "current view" pass is made from the camera the stage has, exactly. A static view's name
  // does not follow a hand orbit or a wheel zoom, so the camera is read off the stage rather
  // than taken from the view's name; Orbit, Drone and POV move on their own and keep their own
  // motion, which is what keeps a pass reproducible.
  const stageFrame = cameraChoice === "current" && renderer.isStaticCameraView(previousView)
    ? renderer.captureViewFrame()
    : undefined;
  // The same camera as an adjustment of the view's fit, so a file of another shape - a
  // portrait Short from a landscape stage - fits the pattern the way the stage did instead
  // of cropping the stage's exact frame to its own width.
  const stageAdjustment = stageFrame ? renderer.captureViewAdjustment() : undefined;
  // Whether that camera was the viewer's own aim: put back as such afterwards, so it is still
  // kept through pattern changes and remembered across a reload.
  const stageWasAimed = renderer.isCameraAimed();
  const previousFirstPersonFov = renderer.getFirstPersonFov();
  // A POV pass looks through the wider export lens, unless it is the stage's own view and the
  // viewer has zoomed it with the wheel: then the file keeps that zoom.
  const previousPovFov = renderer.getPovFov();
  if (exportView === "first-person" && !(cameraChoice === "current" && previousPovFov !== undefined)) {
    renderer.setFirstPersonFov(EXPORT_POV_FOV);
    renderer.setPovFov(undefined);
  }
  showExportOverlay(`Preparing ${width}x${height}...`);
  let writer: VideoFileWriter | undefined;
  let hardware = false;
  try {
    renderer.setViewAdjustment(stageAdjustment);
    // Applied even when it is the stage's own view, so the pass starts from that view's
    // framing rather than wherever live playback left the camera.
    applyCameraView(exportView);
    // Entering POV clears its wheel zoom, and a routine's own load may have left the view, so a
    // "current view" POV pass puts the stage's zoom back here.
    if (exportView === "first-person" && cameraChoice === "current") renderer.setPovFov(previousPovFov);
    setPlaybackState(false);
    // beginExport pins the drawing buffer and re-frames at that size. It is deliberately not a
    // setSchedule: that disposes the imported clip this pass renders.
    renderer.beginExport(width, height);
    showExportFrameShape();
    // A "current view" pass then holds the frame beginExport fitted with the stage's
    // adjustment, so a wheel that is still settling cannot move the shot.
    if (stageAdjustment) renderer.holdViewFrame(renderer.captureViewFrame());
    const { hardwareEncoderAvailable, VideoFileWriter } = await import("./export/videoFile");
    hardware = await hardwareEncoderAvailable(width, height, frameRate, bitrate);
    writer = new VideoFileWriter(renderer.getCanvas(), { width, height, frameRate, bitrate, hardware, audioLater: false });
    await writer.start();

    // One beat is one second of the clip, and the frames are counted rather than stepped so
    // the pass writes exactly the frames the grid asked for.
    let frameIndex = 0;
    const stepSeconds = 1 / frameRate;
    const renderStartedAt = performance.now();
    const timing: ExportTiming = { frames: 0, drawMs: 0, encodeMs: 0 };
    while (frameIndex < frameCount) {
      const frameStartedAt = performance.now();
      if (exportCancelled) {
        // Stop the encoder where it is: no file is finished and nothing is downloaded.
        await writer.cancel();
        message.textContent = "Export cancelled.";
        message.className = "message";
        return;
      }
      renderer.render(frameIndex * stepSeconds, secondsPerBeat);
      const drawnAt = performance.now();
      await writer.addFrame(frameIndex);
      timing.frames += 1;
      timing.drawMs += drawnAt - frameStartedAt;
      timing.encodeMs += performance.now() - drawnAt;
      frameIndex += 1;
      if (frameIndex % 15 === 0) {
        setExportProgress(
          (frameIndex / frameCount) * 100,
          exportFrameStatus(frameIndex, frameCount, frameRate, renderStartedAt, `${width}x${height} at ${frameRate.toFixed(2)} fps`, timing),
        );
      }
    }

    setExportProgress(100, "Writing the MP4 file...");
    const result = await writer.finish();
    if (result.blob !== undefined) {
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = exportShortFileName(entry.name, orientation);
      link.click();
      URL.revokeObjectURL(url);
    }
    message.textContent = `Exported ${frameIndex} frames - ${width}x${height} - ${frameRate.toFixed(2)} fps - ${length.loops} loops of ${length.unitSeconds.toFixed(2)} s = ${length.seconds.toFixed(2)} s - ${(result.bytes / 1048576).toFixed(1)} MB - no sound${length.colourExact ? "" : " - the prop colours swap when it loops"}${encoderNote(hardware)}`;
    message.className = "message success";
  } catch (err) {
    await writer?.cancel();
    message.textContent = err instanceof Error ? `Export failed: ${err.message}` : "Export failed.";
    message.className = "message error";
  } finally {
    passAbort.abort();
    if (exportAbort === passAbort) exportAbort = undefined;
    writer?.close();
    hideExportOverlay();
    hideExportFrameShape();
    renderer.releaseViewFrame();
    renderer.setViewAdjustment(undefined);
    renderer.endExport();
    if (renderer.getCameraView() !== previousView) applyCameraView(previousView);
    // endExport has just re-framed for the window, so the camera the stage had is put back
    // exactly: setting up an export must not move the view the user was looking at.
    if (stageFrame) renderer.applyViewFrame(stageFrame, stageWasAimed);
    if (renderer.getFirstPersonFov() !== previousFirstPersonFov) {
      renderer.setFirstPersonFov(previousFirstPersonFov);
    }
    renderer.setPovFov(previousPovFov);
    exporting = false;
    exportShortBtn.disabled = false;
    // A catalogue clip plays by itself, so the pass hands playback back where it was
    // rather than parking the clip the way a routine export leaves the routine.
    clock.reset();
    previousAudioBeat = 0;
    setPlaybackState(wasPlaying);
    requestAnimationFrame(animate);
  }
}

exportShortBtn.addEventListener("click", () => { void exportCatalogueShort(); });

loadSavedRoutines();
// The shipped routines are bundled, so they join the picker straight after the saved ones.
loadBuiltinRoutines();

// NOTE: this call must stay BELOW the routine state block (routineStore / activeRoutineLines /
// routineHighlighter / routineTimelineContainer are declared there). loadPattern() resets the routine
// playback state, so calling it earlier throws "Cannot access 'activeRoutineLines' before
// initialization" during module init - which aborts everything after it, including the catalogue
// fetch and the render loop (blank screen, no collections).
const openingRoutine = readSharedRoutine(window.location.hash);
openLinkedPattern();
// The camera the page was last looking from, put back after the first pattern framed it. A link
// with settings in it names its own, or means the front.
restoreSavedCamera();
if (pageQuery.has("prop")) {
  const linkedView = cameraButtons.find(button => button.dataset.camera === (pageQuery.get("view") ?? "front"));
  if (linkedView && linkedView.dataset.camera !== renderer.getCameraView()) linkedView.click();
}
if (openingRoutine !== undefined) openSharedRoutine(openingRoutine);
else if (queryRoutine !== null) openBuiltinRoutine(queryRoutine);
if (routineStore.damaged) {
  message.textContent = "Some of your saved routines could not be read. Nothing has been deleted: the unreadable data is still kept in this browser.";
  message.className = "message error";
}

requestAnimationFrame(animate);

// Other locations are built when first shown (or ahead of a routine that visits them), or
// once the page has been left alone (see preloadWhenIdle): building all of them straight
// after load held the page for up to half a second each.

/** How long without a click, key, wheel or camera move before the other locations are built. */
const PRELOAD_IDLE_MS = 10000;
/**
 * How long each frame may spend building a location. Builds go in steps of a few milliseconds
 * (see JugglingRenderer.advanceLocationBuild), so a preload slows frames a little for a while
 * rather than stopping the stage for a second at a time.
 */
const PRELOAD_SLICE_MS = 4;
const preloadPanel = document.querySelector<HTMLElement>("#preload")!;
const preloadButton = document.querySelector<HTMLButtonElement>("#preload-button")!;
const preloadCountdown = document.querySelector<HTMLElement>("#preload-countdown")!;
const preloadProgress = document.querySelector<HTMLElement>("#preload-progress")!;
const preloadProgressBar = document.querySelector<HTMLProgressElement>("#preload-progress-bar")!;
const preloadOnLaunchToggle = document.querySelector<HTMLInputElement>("#preload-on-launch")!;
rememberCheckbox(preloadOnLaunchToggle, "juggling.preloadOnLaunch");
let lastActivityAt = performance.now();
let lastCameraPose = "";
/** Set by the button or the preload-on-launch setting: the preload then runs to the end, whatever input comes meanwhile. */
let preloadRequested = preloadOnLaunchToggle.checked;
for (const type of ["pointerdown", "keydown", "wheel"] as const) {
  window.addEventListener(type, () => { lastActivityAt = performance.now(); }, { capture: true, passive: true });
}
preloadButton.addEventListener("click", () => { preloadRequested = true; });
preloadOnLaunchToggle.addEventListener("change", () => {
  preloadRequested = preloadOnLaunchToggle.checked;
});

/**
 * Called every frame. While any location is unbuilt, a button in the top left builds them all
 * now, and counts down to when they are built anyway: once the page has been idle for
 * PRELOAD_IDLE_MS. They are built one at a time, under a progress bar. Input stops an idle
 * preload, which picks up where it left off at the next idle spell; the button's runs on.
 */
function preloadWhenIdle(now: number): void {
  const pose = renderer.cameraPoseKey();
  if (pose !== lastCameraPose) {
    lastCameraPose = pose;
    lastActivityAt = now;
  }
  const waiting = LOCATION_IDS.filter(location => !renderer.isLocationBuilt(location));
  preloadPanel.hidden = waiting.length === 0;
  if (waiting.length === 0) {
    preloadRequested = false;
    return;
  }
  const idleFor = now - lastActivityAt;
  const running = preloadRequested || idleFor >= PRELOAD_IDLE_MS;
  preloadButton.hidden = running;
  if (!running) {
    preloadProgress.hidden = true;
    const countdown = `${Math.ceil((PRELOAD_IDLE_MS - idleFor) / 1000)}s`;
    if (preloadCountdown.textContent !== countdown) preloadCountdown.textContent = countdown;
    return;
  }
  preloadProgress.hidden = false;
  const built = renderer.advanceLocationBuild(waiting[0], performance.now() + PRELOAD_SLICE_MS);
  preloadProgressBar.value = 1 - (waiting.length - (built ? 1 : 0)) / LOCATION_IDS.length;
}

function escapeHtml(value: string): string {

  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
