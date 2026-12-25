export const LAB_SIDE = { INHOUSE: "inhouse", OUTSIDE: "outside" };

export const LAB_SIDES = Object.values(LAB_SIDE);

export const LAB_SIDE_LABEL = {
  [LAB_SIDE.INHOUSE]: "In-house lab",
  [LAB_SIDE.OUTSIDE]: "Outside lab",
};

export const otherSide = (side) =>
  side === LAB_SIDE.OUTSIDE ? LAB_SIDE.INHOUSE : LAB_SIDE.OUTSIDE;

export const sideOfTest = (labRoute, orderIsOutsourced) =>
  labRoute || (orderIsOutsourced ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE);
