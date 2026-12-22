/**
 * The publications a practice gate offers to the reference library application (Field Library),
 * beyond the field notes every practice gate holds. They are original demonstration texts. They
 * are stored as protected content and served only against a grant, so no application bundles them.
 *
 * Plain text: blank lines separate paragraphs, and a paragraph starting "## " is a subheading.
 */
export const PUBLICATIONS: ReadonlyArray<{ id: string; title: string; body: string }> = [
  {
    id: 'hedgerow-year',
    title: 'A year along one hedge',
    body: `A hedge is the easiest wild place to visit, because you can do it on the way to somewhere else. This notebook follows one stretch of it, about two hundred paces between a field gate and a culvert, through a year of short visits.

## Late winter

The hedge is mostly structure now: grey hawthorn, the red new wood of dogwood, and ivy holding the only green. Look low. The first leaves of cow parsley are already out, flat to the ground, taking light while nothing above them can.

Hazel catkins hang open on still mornings. Tap one and the pollen lifts like smoke. The female flower it is looking for is a red tuft smaller than a grain of rice, on the same branch, easy to miss for a lifetime.

## Spring

Blackthorn flowers before it has leaves, so the white is whole and unbroken. Three weeks later hawthorn flowers after its leaves, and the two are told apart from across a field by that alone.

The hedge gets loud. A wren is a very small bird with a very large voice, and it sings from inside, where you cannot see it. Stop for two minutes and it will usually come to see you.

## High summer

Everything is the same green and nothing is obvious. This is the month for patience: a leaf rolled into a tube, a patch of froth on a stem, a line of pale tunnel wandering inside a bramble leaf. Each is somebody’s house.

## Autumn

Sloes, hips, haws, and the split pink capsules of spindle with their orange seeds, the least likely colours in the whole year. The thrushes arrive and strip the hawthorn from one end to the other, in order, as if working down a list.

## What one hedge teaches

No single visit shows much. The record does. Write the date, the weather in three words, and one thing you had not noticed before. After a year you will have a calendar that belongs to that hedge and no other.`
  },
  {
    id: 'tide-line',
    title: 'Reading the tide line',
    body: `The sea leaves a list behind it twice a day. It is not sorted by what things are, but by how they float, and learning that sorting is most of the skill.

## Where to stand

Walk the highest wrack line first, the dry crust of old weed furthest up the beach. It holds what the biggest tides brought, weeks of it. The wet line below holds this morning’s.

## Lightest things

Cuttlebone, white and chalky, floats high and travels a long way. So do the empty egg cases of skates and dogfish: black or amber pouches with horns at the corners. Hold one to the light. If it is empty and split at one end, something hatched.

## Heavier things

Whelk egg masses look like pale sponge. Shells collect where the slope changes, often all the same way up, because the water that dropped them was slowing from one direction.

## Holdfasts

A kelp that has come ashore brings its root-like holdfast with it, and the holdfast brings a small town: brittle stars, worms, tiny crabs. Look, then put it back below the water if anything in it is moving.

## Wood and glass

A board full of round tunnels has been at sea long enough for shipworm, which is not a worm but a clam that eats timber. Frosted glass has been rolled for years. Both are clocks, of a rough kind.

## Keeping notes

Record the tide, the wind direction of the last three days, and what there was most of. Strandings follow weather. After a few months you will be able to guess what a south-westerly is going to deliver, and be wrong often enough to keep walking.`
  },
  {
    id: 'night-walking',
    title: 'After dark: a night-walking notebook',
    body: `Most people who walk at night walk too fast, behind a bright torch, and see a white circle of path. The night is better with the torch in your pocket.

## Waiting for eyes

Your eyes need about twenty minutes to become useful in the dark, and one glance at a phone starts the clock again. Stand still at the beginning. The sky stops being black and becomes a dark grey with shapes in it.

## Looking sideways

The centre of your eye is poor in faint light. To see a dim thing, look slightly beside it. A distant gate or a faint cluster of stars appears, and vanishes when you look straight at it.

## Sound first

At night you hear before you see. A regular rustle that stops when you stop is usually something small deciding about you. A loud snuffling and complete lack of caution in the leaf litter is very often a hedgehog.

Tawny owls are doing two different things in the familiar call: a sharp "ke-wick" and a long hoot, often from two birds answering each other.

## Edges

Moths, bats and the things that eat both use edges: a hedge, a stream, the side of a wood. Walk the edge rather than the middle of the field.

## Coming home

Tell someone where you are going. Take the torch even if you mean not to use it, stay on ground you know by daylight, and leave sleeping things alone. The point is to be there without changing what is there, and to go home having seen it as it is when nobody is looking.`
  }
];
