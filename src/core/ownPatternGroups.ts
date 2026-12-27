/**
 * How the app's own collection is grouped in the pattern list: the headings in order, and the
 * patterns under each. The list sorts a group by name, so their order here does not matter.
 */
const GROUPS: readonly { heading: string; patterns: readonly string[] | RegExp }[] = [
  { heading: "Landmarks", patterns: [
    "Ben There, Juggled That", "Giant's Cause We Can", "Give Me Liberty or Give Me Five", "Henge Your Bets",
    "London at Eye Level", "London Bridge Is Throwing Down", "Mind the Gap", "Off the Wall", "Taj Ma-Ball",
    "The Eyeful Tower", "The Great Pyramid of Geezers", "The Leaning Tower of Pizzas",
  ] },
  { heading: "Towers and stacks", patterns: [
    "A Piece of Cake", "Gene Pool", "Pole Position", "Pyramid Scheme", "Snakes and Ladders", "Stairway to Seven",
    "Trickle-Down Economics", "Waterfall",
  ] },
  { heading: "On the move", patterns: [
    "Ballroom Waltz", "Band on the Run", "Carousel", "Cogwheels", "Crossroads", "Daylight Robbery", "Grand Chain",
    "Passing Without a Partner", "Ringing the Changes", "Traffic Jam Session",
  ] },
  { heading: "Lines, rings and pictures", patterns: [
    "Arc Rivals", "Assembly Line", "Guard of Honour", "Hot Potato", "Lighthouse", "Mexican Wave", "Pipe Organ",
    "Seven-Pointed Star", "The Big Picture",
  ] },
  { heading: "Animals", patterns: ["Claw and Order", "Herd Mentality", "On Porpoise", "Shell Company", "Winging It"] },
  { heading: "Space and sport", patterns: [
    "Jugglenaut", "Solar System", "Ten-Pin Bowling", "The Gravity of the Situation",
  ] },
  { heading: "Juggling jugglers", patterns: /Juggling Jugglers/ },
  { heading: "Big numbers and jokes", patterns: [
    "12 people", "12 people but 6 dont know how to juggle", "24-Ball Mills Mess", "36-Ball Shower",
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
