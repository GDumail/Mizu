/** [English, French] epithets. EN reads "Moon Kohaku", FR reads "Kohaku de Lune". */
export const EPITHETS: [string, string][] = [
  ['Dawn', "de l'Aube"], ['Dusk', 'du Crépuscule'], ['Moon', 'de Lune'], ['Sun', 'du Soleil'], ['Mist', 'de Brume'],
  ['River', 'de Rivière'], ['Snow', 'des Neiges'], ['Bamboo', 'du Bambou'], ['Cherry', 'de Cerisier'], ['Maple', "d'Érable"],
  ['Pine', 'de Pin'], ['Lotus', 'de Lotus'], ['Stone', 'de Pierre'], ['Willow', 'du Saule'], ['Cloud', 'des Nuages'],
  ['Rain', 'de Pluie'], ['Ember', 'de Braise'], ['Pearl', 'de Perle'], ['Jade', 'de Jade'], ['Coral', 'de Corail'],
  ['Amber', "d'Ambre"], ['Ink', "d'Encre"], ['Silk', 'de Soie'], ['Lantern', 'de Lanterne'], ['Temple', 'du Temple'],
  ['Garden', 'du Jardin'], ['Wellspring', 'de Source'], ['Breeze', 'de Brise'], ['Frost', 'de Givre'], ['Star', "d'Étoile"],
  ['Comet', 'de Comète'], ['Tide', 'de Marée'], ['Shore', 'du Rivage'], ['Reed', 'de Roseau'], ['Petal', 'de Pétale'],
  ['Feather', 'de Plume'], ['Shadow', "d'Ombre"], ['Echo', "d'Écho"], ['Whisper', 'de Murmure'], ['Ripple', 'de Ride'],
  ['Dew', 'de Rosée'], ['Aurora', "d'Aurore"], ['Thunder', 'du Tonnerre'], ['Ocean', "d'Océan"], ['Sky', 'du Ciel'],
  ['Ash', 'de Cendre'], ['Honey', 'de Miel'], ['Plum', 'de Prune'], ['Iris', "d'Iris"], ['Wisteria', 'de Glycine'],
  ['Camellia', 'de Camélia'], ['Firefly', 'de Luciole'], ['Crane', 'de Grue'], ['Heron', 'de Héron'], ['Dragonfly', 'de Libellule'],
  ['Lake', 'du Lac'], ['Valley', 'de la Vallée'], ['Summit', 'du Sommet'], ['Evening', 'du Soir'], ['Velvet', 'de Velours'],
];

/** Title nouns for the rarest koi (epic and above), [EN, FR]. */
export const NOUNS: Record<string, [string, string]> = {
  spirit: ['Spirit', 'Esprit'], dream: ['Dream', 'Rêve'], wish: ['Wish', 'Vœu'], wanderer: ['Wanderer', 'Vagabond'],
  dancer: ['Dancer', 'Danseur'], song: ['Song', 'Chant'], veil: ['Veil', 'Voile'], glimmer: ['Glimmer', 'Lueur'],
  guardian: ['Guardian', 'Gardien'], sage: ['Sage', 'Sage'], emperor: ['Emperor', 'Empereur'], dragon: ['Dragon', 'Dragon'],
  phoenix: ['Phoenix', 'Phénix'], shogun: ['Shōgun', 'Shōgun'], oracle: ['Oracle', 'Oracle'],
  kami: ['Kami', 'Kami'], celestial: ['Celestial', 'Céleste'], eternal: ['Eternal', 'Éternel'], origin: ['Origin', 'Origine'],
  infinity: ['Infinity', 'Infini'],
};

export const RARITY_NOUNS: Record<number, string[]> = {
  4: ['spirit', 'dream', 'wish', 'wanderer', 'dancer', 'song', 'veil', 'glimmer'],
  5: ['guardian', 'sage', 'emperor', 'dragon', 'phoenix', 'shogun', 'oracle'],
  6: ['kami', 'celestial', 'eternal', 'origin', 'infinity'],
};
