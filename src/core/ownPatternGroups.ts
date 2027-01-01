/**
 * How the app's own collection is grouped in the pattern list: the headings in order, and the
 * patterns under each. The list sorts a group by name, so their order here does not matter.
 */
const GROUPS: readonly { heading: string; patterns: readonly string[] | RegExp }[] = [
  { heading: "Landmarks", patterns: [
    "Ben There, Juggled That", "Giant's Cause We Can", "Give Me Liberty or Give Me Five", "Henge Your Bets",
    "London at Eye Level", "London Bridge Is Throwing Down", "Mind the Gap", "Off the Wall", "Spaghetti Junction", "Taj Ma-Ball",
    "The Eyeful Tower", "The Great Pyramid of Geezers", "The Leaning Tower of Pizzas",
  ] },
  { heading: "Towers and stacks", patterns: [
    "A Piece of Cake", "Gene Pool", "Jenga Unchained", "Pole Position", "Pyramid Scheme", "Snakes and Ladders", "Stairway to Seven",
    "Tall Order", "Trickle-Down Economics", "Waterfall",
  ] },
  { heading: "On the move", patterns: [
    "Ballroom Waltz", "Band on the Run", "Carousel", "Cogwheels", "Crossroads", "Daylight Robbery", "Grand Chain",
    "Passing Without a Partner", "Queue Jumper", "Ringing the Changes", "Traffic Jam Session",
  ] },
  { heading: "Lines, rings and pictures", patterns: [
    "Arc Rivals", "Assembly Line", "Auld Lang Synchronised", "Cat's Cradle", "Flash Mob (may lag your phone)", "Flock Around the Clock", "Guard of Honour", "Hot Potato", "Lighthouse", "Mexican Wave", "Pipe Organ",
    "Seven-Pointed Star", "The Big Picture",
  ] },
  { heading: "Animals", patterns: [
    "Ants in Your Pants", "Bee-hive Yourself", "Claw and Order", "Herd Mentality", "Loch Mess Monster", "On Porpoise", "Shell Company",
    "Snake, Rattle and Roll", "Tentacle Difficulties", "The Centipede Hustle", "The Emperor's New Throws", "Winging It",
  ] },
  { heading: "Space and sport", patterns: [
    "Beam Me Up", "It's Just Not Cricket", "Jugglenaut", "New Balls, Please", "Oar-some", "Saturn Day Night Fever", "Scrum Together",
    "Solar System", "Ten-Pin Bowling", "Volley Good Show",
  ] },
  { heading: "Everyday life", patterns: [
    "A Walk in the Park", "Are We There Yet?", "Baggage Reclaim", "Buffering", "Couch to 5-Ball", "Herding Cats", "Musical Chairs",
    "Net Worth", "Pull Yourselves Together", "The Floor Is Lava", "Unexpected Item in the Bagging Area",
  ] },
  { heading: "Maths", patterns: [
    "Easy as Pi", "Gasket Case", "Hip to Be Squared", "Infinite Loop", "Magic Square", "Mean Average", "Pascal's Try-Angle", "Prime Suspects",
    "Sum Mistake", "Telling Fibs", "There Are 10 Kinds of People", "Venn Will I See You Again",
  ] },
  { heading: "Physics", patterns: [
    "Black Hole", "Entropy Isn't What It Used to Be", "Going Critical", "Knock-On Effect", "Node Problem",
    "Opposites Attract", "Prism Break", "Quantum Leap", "Schrödinger's Cascade", "Slit Decision",
    "Swing States", "The Gravity of the Situation",
  ] },
  { heading: "Games", patterns: [
    "Behind You", "Check, Mate", "Chomp", "Domino Defect", "Falling Into Place",
    "Hit and Miss", "Invade My Space", "Pong Way Round", "Rock, Paper, Scissors", "Tilt",
    "Whack-a-Mole", "Why Did the Juggler Cross the Road?",
  ] },
  { heading: "Juggling jugglers", patterns: /Juggling Jugglers|^(Human Resources|It's Raining Men|Mills Mess of People|Passing the Buck|Pyramid Scheme: Phase Two)$/ },
  { heading: "Big numbers and jokes", patterns: [
    "Ball Pit", "Dodge This", "Everybody Panic", "Group Project", "Reply All", "12 people", "12 people but 6 dont know how to juggle", "24-Ball Mills Mess", "36-Ball Shower",
    "6 people but 3 people who dont know how to juggle (15-high)", "69-Ball Cascade",
    "\"STOP GIVING ME THE BALLS\" -juggler 2 (69-high)",
  ] },
];

/** The heading for patterns that have not been given a group yet, which come last. */
export const UNGROUPED = "Everything else";
export const OWN_PATTERN_HEADINGS: readonly string[] = [...GROUPS.map(group => group.heading), UNGROUPED];

/** Which heading one of the app's own patterns goes under, as its place in OWN_PATTERN_HEADINGS. */
export function ownPatternGroup(name: string): number {
  const index = GROUPS.findIndex(({ patterns }) => patterns instanceof RegExp ? patterns.test(name) : patterns.includes(name));
  return index === -1 ? GROUPS.length : index;
}
