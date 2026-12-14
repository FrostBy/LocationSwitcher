export interface Point {
  lat: number;
  lng: number;
}

export function validPoint({ lat, lng }: Point) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    Number.isFinite(lng) && Math.abs(lng) <= 180;
}
