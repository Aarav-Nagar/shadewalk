// Streets considered for the page, and the ones picked. See scripts/survey-blocks.mjs.
// A street passes if (1) it is a commercial block, not a school or housing, (2) sidewalks are mapped along
// at least 70% of both sides, (3) both sidewalks get at least 90 minutes of sun, so there is a choice to
// make, and (4) at least 80% of its sidewalk shade comes from buildings with a tagged height or floor count.
// The thresholds were written down after seeing the survey table (Miami misses the last one by a point),
// but before any search was run. From those that passed we took three cities with different directions.
export const chosen = ['tucson-stone', 'austin-congress', 'la-spring', 'phoenix-adams'];
export const candidates = [
  { id: 'phoenix-adams', city: 'Phoenix, Arizona', street: 'East Adams Street', from: 'Central Avenue', to: '1st Street',
    centre: [33.449312, -112.073185], origin: [33.449312, -112.073185], sidewalkIds: [1093994929, 1093034794], pitOffsets: [2, -1.25], landmark: 209130146 },
  { id: 'tucson-congress', city: 'Tucson, Arizona', street: 'East Congress Street', from: 'North Stone Avenue', to: 'North Scott Avenue', centre: [32.2219, -110.9698] },
  { id: 'tucson-stone', city: 'Tucson, Arizona', street: 'North Stone Avenue', from: 'East Congress Street', to: 'East Pennington Street', centre: [32.2226, -110.9707] },
  { id: 'austin-congress', city: 'Austin, Texas', street: 'Congress Avenue', from: 'East 6th Street', to: 'East 7th Street', centre: [30.2688, -97.7425] },
  { id: 'austin-6th', city: 'Austin, Texas', street: 'East 6th Street', from: 'Brazos Street', to: 'San Jacinto Boulevard', centre: [30.2671, -97.7405] },
  { id: 'miami-flagler', city: 'Miami, Florida', street: 'East Flagler Street', from: 'Northeast 1st Avenue', to: 'Northeast 2nd Avenue', centre: [25.7743, -80.1911] },
  { id: 'miami-1st', city: 'Miami, Florida', street: 'Northeast 1st Street', from: 'North Miami Avenue', to: 'Northeast 1st Avenue', centre: [25.7755, -80.1932] },
  { id: 'la-broadway', city: 'Los Angeles, California', street: 'South Broadway', from: 'West 7th Street', to: 'West 8th Street', centre: [34.0445, -118.2541] },
  { id: 'la-spring', city: 'Los Angeles, California', street: 'South Spring Street', from: 'West 5th Street', to: 'West 6th Street', centre: [34.0475, -118.2497] },
  { id: 'atlanta-peachtree', city: 'Atlanta, Georgia', street: 'Peachtree Street Northeast', from: 'Ellis Street Northeast', to: 'Andrew Young International Boulevard Northeast', centre: [33.7585, -84.3873] },
  { id: 'atlanta-broad', city: 'Atlanta, Georgia', street: 'Broad Street Northwest', from: 'Walton Street Northwest', to: 'Luckie Street Northwest', centre: [33.7564, -84.3894] },
];
