import fs from "fs";
import { GMPFunctions, mpz_ptr } from "gmp-wasm";
import { ALPHA } from "./constants";

/*
  Read from `numbers` file and initialise mpz_t constants.
*/
export async function initialiseNumbers(binding: GMPFunctions): Promise<{
  N: mpz_ptr;
  C: mpz_ptr;
  I: mpz_ptr;
}> {
  const nums = fs.readFileSync("./numbers", "utf8");
  const [N, C, I] = nums.split("\n").map((digits) => {
    const x = binding.mpz_t();
    binding.mpz_init(x);
    binding.mpz_set_string(x, digits, ALPHA.length);
    return x;
  });

  return { N, C, I };
}
