import { createRandom, type Random } from "./random.ts";
import { type LngLat, offsetBy } from "./routes.ts";

// Made-up people and places, for the seed and the simulation's proof of
// delivery (invariant 10). The street names are
// invented words, not Leeds streets. Postcode districts are real LS districts
// so addresses look local; the unit after them is random.

const FIRST_NAMES = [
  "Amira",
  "Ben",
  "Callum",
  "Dana",
  "Elliot",
  "Farah",
  "Grace",
  "Harvey",
  "Isla",
  "Jamal",
  "Keira",
  "Liam",
  "Maya",
  "Nathan",
  "Olivia",
  "Priya",
  "Quentin",
  "Rosa",
  "Sami",
  "Tilly",
  "Usman",
  "Violet",
  "Wes",
  "Yasmin",
  "Zach",
  "Aoife",
  "Bilal",
  "Chloe",
  "Dev",
  "Erin",
] as const;

const LAST_NAMES = [
  "Ashdown",
  "Bramwell",
  "Caddick",
  "Dunmore",
  "Elsworth",
  "Fairclough",
  "Garside",
  "Holroyd",
  "Ingham",
  "Jowett",
  "Kershaw",
  "Lumb",
  "Marsden",
  "Nuttall",
  "Oddie",
  "Pickles",
  "Quarmby",
  "Rawnsley",
  "Sugden",
  "Thwaite",
  "Uttley",
  "Varley",
  "Whiteley",
  "Yeadon",
  "Ackroyd",
  "Booth",
] as const;

const STREET_WORDS = [
  "Brindlemoor",
  "Quillsby",
  "Tansleigh",
  "Corvenhall",
  "Mistlethorpe",
  "Fennick",
  "Larkwater",
  "Sorrelby",
  "Thistlecombe",
  "Ravensgarth",
  "Wickenby",
  "Hollinbeck",
  "Marrowfield",
  "Pellerton",
  "Ashcombe Vale",
  "Gildersome Brook",
  "Knotwillow",
  "Starling Cross",
] as const;

const STREET_TYPES = [
  "Mews",
  "Rise",
  "Grove",
  "Close",
  "Walk",
  "Court",
  "Gardens",
  "Terrace",
  "Row",
  "Lane",
] as const;

// Rough centres of the LS districts around the route, to give each address the
// nearest one.
const DISTRICTS: readonly { district: string; centre: LngLat }[] = [
  { district: "LS1", centre: [-1.548, 53.797] },
  { district: "LS2", centre: [-1.549, 53.804] },
  { district: "LS3", centre: [-1.565, 53.801] },
  { district: "LS4", centre: [-1.585, 53.808] },
  { district: "LS6", centre: [-1.575, 53.818] },
  { district: "LS7", centre: [-1.535, 53.817] },
  { district: "LS9", centre: [-1.52, 53.797] },
  { district: "LS11", centre: [-1.556, 53.783] },
  { district: "LS12", centre: [-1.592, 53.789] },
];

// Letters a postcode unit may use.
const UNIT_LETTERS = [
  "A",
  "B",
  "D",
  "E",
  "F",
  "G",
  "H",
  "J",
  "L",
  "N",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "W",
  "X",
  "Y",
  "Z",
] as const;

export function fakePerson(random: Random): string {
  return `${random.pick(FIRST_NAMES)} ${random.pick(LAST_NAMES)}`;
}

// Distinct people, for the drivers.
export function fakePeople(random: Random, count: number): string[] {
  const names = new Set<string>();
  while (names.size < count) names.add(fakePerson(random));
  return [...names];
}

export function fakeAddress(
  random: Random,
  [lng, lat]: LngLat,
): { address: string; postcode: string } {
  const nearest = DISTRICTS.reduce((best, candidate) =>
    Math.hypot(candidate.centre[0] - lng, candidate.centre[1] - lat) <
    Math.hypot(best.centre[0] - lng, best.centre[1] - lat)
      ? candidate
      : best,
  );
  return fakeAddressIn(random, nearest.district);
}

function fakeAddressIn(random: Random, district: string): { address: string; postcode: string } {
  const unit = `${String(random.int(1, 9))}${random.pick(UNIT_LETTERS)}${random.pick(UNIT_LETTERS)}`;
  return {
    address: `${String(random.int(1, 120))} ${random.pick(STREET_WORDS)} ${random.pick(STREET_TYPES)}, Leeds`,
    postcode: `${district} ${unit}`,
  };
}

// The districts a dispatcher's order can be in.
export const DELIVERY_DISTRICTS: readonly string[] = DISTRICTS.map(({ district }) => district);

// An address for a new order, in any delivery district. Where it is comes
// from its postcode (pointFor).
export function fakeOrderAddress(random: Random): { address: string; postcode: string } {
  return fakeAddressIn(random, random.pick(DELIVERY_DISTRICTS));
}

// How far east or north of its district's centre a postcode sits, at most, in
// metres.
const DISTRICT_SCATTER_METRES = 400;

// A postcode typed in any case and spacing, as "LS6 2AB", or undefined when it
// is not one in DELIVERY_DISTRICTS.
export function parsePostcode(text: string): string | undefined {
  const [, district, unit] =
    /^([A-Z]{1,2}\d{1,2})\s*(\d[A-Z]{2})$/.exec(text.trim().toUpperCase()) ?? [];
  if (district === undefined || unit === undefined) return undefined;
  return DELIVERY_DISTRICTS.includes(district) ? `${district} ${unit}` : undefined;
}

// Where an address with that postcode is: near its district's centre, and the
// same place every time. There is no geocoding.
export function pointFor(postcode: string): LngLat {
  const found = DISTRICTS.find(({ district }) => district === postcode.split(" ")[0]);
  if (found === undefined) throw new RangeError("not a postcode in a delivery district");
  const random = createRandom(`postcode:${postcode}`);
  const scatter = () => random.int(-DISTRICT_SCATTER_METRES, DISTRICT_SCATTER_METRES);
  return offsetBy(found.centre, scatter(), scatter());
}

// A placeholder signature: one wavy SVG path in a 200 by 60 box.
export function fakeSignature(random: Random): string {
  const points = Array.from({ length: 6 }, (_, index) => {
    const x = 10 + index * 36;
    return `${String(x)} ${String(random.int(10, 50))}`;
  });
  return `M${points.join(" L")}`;
}
