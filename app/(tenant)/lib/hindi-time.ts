/** The part of the day an hour (0 to 23) is in: Hindi says "रात 9:29 बजे", not am and pm. */
export const hindiPart = (h: number): string => (h < 4 ? 'रात' : h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 20 ? 'शाम' : 'रात');
