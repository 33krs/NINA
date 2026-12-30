# Practice patients

The twenty patients that [the seed](../apps/api/README.md#practice-patients-seed)
loads. **They are fictitious, and their clinical content has not been validated
by a clinician**: a nursing teacher should review diagnoses, doses, vital signs
and vaccines before using them in class. They are written in
`apps/api/src/seed/seed-patients.ts`.

Ages are those on the day of loading.

| Patient            | Age      | Family   | Story                                                             | Left to do                                 |
| ------------------ | -------- | -------- | ----------------------------------------------------------------- | ------------------------------------------ |
| Mateo Muñoz Rojas  | 12 days  | Muñoz    | Newborn without RUN, physiological jaundice                       | First month control                        |
| Emilia González    | 4 months | González | Born at 35+4 weeks; a cold deferred the 4 month vaccines          | Three pending vaccines                     |
| Sofía Herrera      | 8 months | Herrera  | Mild bronchiolitis                                                | A prescription to dispense; control        |
| Benjamín González  | 3 years  | González | Acute otitis media                                                | Control of the otitis                      |
| Isidora Herrera    | 5 years  | Herrera  | Mild asthma attack                                                |                                            |
| Tomás Castillo     | 7 years  | Castillo | Seasonal allergic rhinitis                                        |                                            |
| Florencia Castillo | 10 years | Castillo | Childhood obesity and a cavity                                    | Nutrition visit                            |
| Martín Vergara     | 14 years | Vergara  | Ankle sprain                                                      | A prescription to dispense                 |
| Antonia Vidal      | 17 years | Vidal    | Dysmenorrhoea and acne                                            |                                            |
| Constanza Paredes  | 22 years | none     | Depressive episode with anxiety, on sertraline                    | A visit on the day of loading              |
| Javiera Rojas      | 27 years | Muñoz    | Postpartum with mild anaemia                                      |                                            |
| Diego Muñoz        | 29 years | Muñoz    | Acute low back pain                                               |                                            |
| Daniela Soto       | 31 years | none     | 30 weeks pregnant with anaemia                                    | dTpa vaccine; a prescription to dispense   |
| Fernanda Araya     | 34 years | González | Hypothyroidism after giving birth                                 |                                            |
| Patricia Reyes     | 42 years | Castillo | Migraine                                                          |                                            |
| Marcelo Castillo   | 45 years | Castillo | Hypertension he had stopped treating, obesity, smoker             |                                            |
| Gloria Morales     | 50 years | Vidal    | Anxiety and insomnia around the menopause                         | Psychology and midwife visits              |
| Luis Vidal         | 58 years | Vidal    | Reflux and dyslipidaemia                                          | Half a delivery pending; a cancelled visit |
| Rosa Pinto         | 72 years | Castillo | Type 2 diabetes, hypertension, knee arthrosis; penicillin allergy | Nutrition visit                            |
| Héctor Vergara     | 81 years | Vergara  | COPD and enlarged prostate                                        | Pneumococcal vaccine; nurse visit          |

Two of the families span generations: Rosa is the mother of Marcelo, whose
children are Tomás and Florencia; Héctor lives with his grandson Martín.
