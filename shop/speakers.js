// Made by tools/build-speakers.mjs from the "Speaker list" sheet in Drive. Change the sheet and run it again; don't edit this by hand.
// Inches, as the makers publish them. circle and bolts: the screw circle. sealed, ported: box size in cubic feet, by its maker or a shop.
export const SPEAKERS = [
  {"id":"dayton-audio-rs180-8","use":"Home stereo","maker":"Dayton Audio","model":"RS180-8","kind":"Woofer","size":7,"cut":5.748,"frame":7.106,"thick":0.197,"depth":3.189,"circle":6.634,"bolts":6,"sealed":0.25,"ported":0.45,"by":"shop"},
  {"id":"celestion-vintage-30","use":"Guitar cabinet","maker":"Celestion","model":"Vintage 30","kind":"Guitar speaker","size":12,"cut":11.142,"frame":12.165,"depth":5.315,"circle":11.693,"bolts":4},
];
// The middle of the list for each size, for someone who hasn't picked a speaker. from, to: the smallest and largest hole among them.
export const COMMON = [];
