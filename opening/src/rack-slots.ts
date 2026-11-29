import { modulo, nearest } from './archive-rack';

// Keep the closest turn of the archive, with overlapping copies near the
// focus so a short row or a single partition has sleeves on both sides.
export function rackSlotOccupied(slotC:number, slotR:number, colAt:number, rowAt:number, columnCount:number, rowCount:number) {
  if (!columnCount || !rowCount) return false;
  const columnVisible=Math.abs(slotC-Math.round(colAt))<=1 || slotC===nearest(modulo(slotC,columnCount),colAt,columnCount);
  const rowVisible=Math.abs(slotR-Math.round(rowAt))<=3 || slotR===nearest(modulo(slotR,rowCount),rowAt,rowCount);
  return columnVisible && rowVisible;
}
