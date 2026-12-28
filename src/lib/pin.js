const PIN_PATTERN = /^\d{4}$/;

export const digitsOnly = (value) => value.replace(/\D/g, "").slice(0, 4);

export const pinProblem = (pin, again) => {
  if (!PIN_PATTERN.test(pin)) return "Enter a 4-digit PIN, numbers only.";
  if (pin !== again) return "The two PINs don't match. Type the same PIN in both boxes.";
  return null;
};
