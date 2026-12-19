const OBVIOUS_PINS = new Set([
  '0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999',
  '1234', '4321', '0123', '3210', '2580', '1122', '1212', '000000', '111111',
  '222222', '333333', '444444', '555555', '666666', '777777', '888888', '999999',
  '123456', '654321', '012345', '543210', '112233', '121212',
]);

export const isObviousPin = (pin) => {
  const clean = String(pin || '').trim();
  if (!/^\d{4}$|^\d{6}$/.test(clean)) return true;
  if (OBVIOUS_PINS.has(clean)) return true;
  if (/^(\d)\1+$/.test(clean)) return true;
  return false;
};
