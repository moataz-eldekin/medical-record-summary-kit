/** Common outpatient medicines (generic names). */
export const DRUGS = [
  "acetaminophen", "albuterol", "allopurinol", "alprazolam", "amiodarone", "amlodipine", "amoxicillin", "budesonide", "formoterol", "ipratropium", "sacubitril", "apixaban", "aripiprazole", "aspirin", "atenolol",
  "atorvastatin", "azithromycin", "budesonide", "bupropion", "buspirone", "carvedilol", "cefdinir", "cephalexin", "cetirizine", "ciprofloxacin", "citalopram",
  "clopidogrel", "cyclobenzaprine", "dapagliflozin", "dexamethasone", "diclofenac", "digoxin", "diltiazem", "doxycycline", "duloxetine", "empagliflozin",
  "enalapril", "escitalopram", "esomeprazole", "famotidine", "fluoxetine", "fluticasone", "furosemide", "gabapentin", "glipizide", "glyburide", "hydralazine",
  "hydrochlorothiazide", "hydrocodone", "ibuprofen", "insulin", "levetiracetam", "levothyroxine", "lisinopril", "loratadine", "losartan", "meloxicam",
  "metformin", "methylprednisolone", "metoprolol", "metronidazole", "montelukast", "naproxen", "nitrofurantoin", "nitroglycerin", "omeprazole", "ondansetron",
  "oxycodone", "pantoprazole", "paroxetine", "pioglitazone", "potassium", "pravastatin", "prednisolone", "prednisone", "pregabalin", "propranolol",
  "quetiapine", "ramipril", "rivaroxaban", "rosuvastatin", "semaglutide", "sertraline", "simvastatin", "sitagliptin", "spironolactone", "sumatriptan",
  "tamsulosin", "tiotropium", "topiramate", "torsemide", "tramadol", "trazodone", "valsartan", "venlafaxine", "warfarin", "zolpidem",
  "adalimumab", "methotrexate", "hydroxychloroquine", "sulfasalazine", "leflunomide", "folic acid", "dulaglutide", "liraglutide", "tirzepatide", "glargine", "lispro", "aspart", "degludec",
  "celecoxib", "etanercept", "infliximab", "triamcinolone", "lidocaine", "losartan", "amlodipine", "insulin glargine",
];

const SALTS = ["chloride", "sodium", "hcl", "hydrochloride", "succinate", "tartrate", "er", "xr", "xl", "sr", "dr", "citrate", "sulfate", "mg", "ml"];

/** "Furosemide" -> "furosemide" for generic names; brand names keep their capital. */
export function tidyMedicineName(name: string): string {
  const cleaned = name.replace(/\s+(tablets?|capsules?|inhaler|suspension|oral solution|solution|syrup|cream|ointment|patch|injection|pen)\b.*$/i, "").trim() || name;
  const parts = cleaned.toLowerCase().split(/[\s/]+/);
  return parts.every((p) => DRUGS.includes(p) || SALTS.includes(p) || /^\d/.test(p) || /^[a-z]{0,2}$/.test(p)) ? cleaned.toLowerCase() : cleaned;
}
