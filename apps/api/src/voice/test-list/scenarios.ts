// Voice ordering test list (rules v7.2): copied from the plan's project files voice-pos/test/scenarios-with-answers.json.
// Regenerate from that file when the plan adds sentences; do not edit by hand.

import type { Scenario } from "../voice-grade.js";

export const TEST_SCENARIOS: Scenario[] = [
{
"id": "A1",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Kay Nena, dalawang Alsa at isang Princess Blue",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
},
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "A2",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "walk-in, tatlong kilo ng Mango",
"expected": {
"intent": "sale",
"customer": {
"match": "walk_in"
},
"actions": [
{
"op": "add",
"product_id": "MAN-KG",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "A3",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "para kay Ate Baby isang sako ng Samrice Sinandomeng tsaka dalawang lima",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C04"
},
"actions": [
{
"op": "add",
"product_id": "SAMSIN-25",
"qty": 1
},
{
"op": "add",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "A4",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Ferdie, 5 sacks Planters, 2 Deliciozo",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C11"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 5
},
{
"op": "add",
"product_id": "DEL-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "A5",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Ka Merly sampung sako Mikami yellow",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C17"
},
"actions": [
{
"op": "add",
"product_id": "MIKYEL-25",
"qty": 10
}
]
},
"previous": ""
},
{
"id": "A6",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Red Rice",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"REDRIC-25",
"REDRIC-KG"
],
"qty": 1
}
]
},
"previous": ""
},
{
"id": "A7",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kalahating kilo ng red rice",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "REDRIC-KG",
"qty": 0.5
}
]
},
"previous": ""
},
{
"id": "A8",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isa't kalahating kilo Sinandomeng",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMSIN-KG",
"qty": 1.5
}
]
},
"previous": ""
},
{
"id": "A9",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Gigi, dos Masterchief, tres Japonica",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C14"
},
"actions": [
{
"op": "add",
"options": [
"MASARO-25",
"ARO-5"
],
"qty": 2
},
{
"op": "add",
"product_id": "MASJAP-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "A10",
"group": "Sale",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Kay Jun, bente sako Dog Rice",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C29"
},
"actions": [
{
"op": "add",
"product_id": "DOGRIC-25",
"qty": 20
}
]
},
"previous": ""
},
{
"id": "A11",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Allan po, ano, tatlong ah Princess Blue, sige po salamat",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C02"
},
"actions": [
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "A12",
"group": "Sale",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Marilyn twelve sacks Sweet Pandan and one Buco Pandan five kilo",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C23"
},
"actions": [
{
"op": "add",
"product_id": "SWEPAN-25",
"qty": 12
},
{
"op": "add",
"product_id": "BUCPAN-5",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B1",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"RIZDIN-25",
"SAMDIN-25",
"SAMDIN-5",
"CRYDIN-25",
"CRYDIN-5",
"AROPREDIN-25",
"WHIARODIN-25"
],
"qty": 2
}
]
},
"previous": ""
},
{
"id": "B2",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Samrice Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"SAMDIN-25",
"SAMDIN-5"
],
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B3",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang sako Samrice Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMDIN-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B4",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Jasmine",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"SAMJAS-25",
"SAMJAS-5",
"JASRED-25"
],
"qty": 2
}
]
},
"previous": ""
},
{
"id": "B5",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong Blue",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"PRIBLU-25",
"PERBLU-25"
],
"qty": 3
}
]
},
"previous": ""
},
{
"id": "B6",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Pandan sako",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"BUCPAN-25",
"SWEPAN-25"
],
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B7",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang five kilo Alsa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"ALS-25"
]
}
]
},
"previous": ""
},
{
"id": "B8",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang kilo Crystal Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "CRYDIN-5",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B9",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong kilo Alsa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"ALS-25"
]
}
]
},
"previous": ""
},
{
"id": "B10",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kalahating sako ng Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"MAN-25"
]
}
]
},
"previous": ""
},
{
"id": "B11",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Malagkit",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"MALSEN-25",
"SUN-25"
],
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B12",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Aroma",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"ARO-5",
"MASARO-25",
"AROPREDIN-25",
"WHIARODIN-25"
],
"qty": 2
}
]
},
"previous": ""
},
{
"id": "B13",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Riz",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RIZDIN-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "B14",
"group": "Same rice, many sizes or names",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "two Sinandomeng",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"SAMSIN-25",
"SAMSIN-5",
"SAMSIN-KG"
],
"qty": 2
}
]
},
"previous": ""
},
{
"id": "C1",
"group": "Numbers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Alsa, labindalawang sako",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 12
}
]
},
"previous": ""
},
{
"id": "C2",
"group": "Numbers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kuwarenta kilos Dog Rice",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "DOGRIC-KG",
"qty": 40
}
]
},
"previous": ""
},
{
"id": "C3",
"group": "Numbers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "otso Planters",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 8
}
]
},
"previous": ""
},
{
"id": "C4",
"group": "Numbers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawa, ay hindi, tatlong Deliciozo",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "DEL-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "C5",
"group": "Numbers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "two... no wait, four Princess Blue",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 4
}
]
},
"previous": ""
},
{
"id": "C6",
"group": "Numbers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Planters 2 tsaka Alsa 3",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 2
},
{
"op": "add",
"product_id": "ALS-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "D1",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nina, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D2",
"group": "Customers",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nina, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C31"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D3",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Michelle dalawang Mango sako",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C07"
},
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "D4",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Lenlen isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C19"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D5",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Len isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "choose",
"options": [
"C18",
"C19"
]
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D6",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Pedro Santos tatlong Planters",
"expected": {
"intent": "sale",
"customer": {
"match": "new"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "D7",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Bogs, dalawang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C06"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "D8",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "para kay Mang Ferdie isang Mango",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C11"
},
"actions": [
{
"op": "add",
"options": [
"MAN-25",
"MAN-5",
"MAN-KG"
],
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D9",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Baby isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C04"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D10",
"group": "Customers",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Rosa, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C30"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "D11",
"group": "Customers",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Vina isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C25"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "E1",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "gawin mong tatlo yung Riz",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "RIZDIN-25",
"qty": 3,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "E2",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "gawin mong tatlo yung Dinorado",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "RIZDIN-25",
"qty": 3,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "E3",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "dagdagan ng isa ang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 1,
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "E4",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "bawasan ng isa yung Samrice",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "SAMSIN-5",
"qty": -1,
"line_id": "L3"
}
]
},
"previous": ""
},
{
"id": "E5",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "tanggalin yung Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "ALS-25",
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "E6",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "palitan ng sako yung Samrice",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_size",
"product_id": "SAMSIN-25",
"line_id": "L3"
}
]
},
"previous": ""
},
{
"id": "E7",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "hindi pala kay Nena, kay Ester",
"expected": {
"intent": "cart_edit",
"customer": {
"match": "found",
"customer_id": "C10"
},
"actions": []
},
"previous": ""
},
{
"id": "E8",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "isa pang Princess Blue",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "E9",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "yung pangalawa, gawing lima",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "ALS-25",
"qty": 5,
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "E10",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "presyo ng Alsa 1150",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1150,
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "E11",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "discount 50 sa Riz",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "RIZDIN-25",
"price": 1250,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "E12",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "tanggalin yung Mango",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [],
"allow_null_actions": true
},
"previous": ""
},
{
"id": "E13",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "wag na yung huli",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "SAMSIN-5",
"line_id": "L3"
}
]
},
"previous": ""
},
{
"id": "E14",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "cancel",
"expected": {
"intent": "cancel",
"customer": null,
"actions": []
},
"previous": ""
},
{
"id": "E15",
"group": "Cart edits",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "dagdag pa ng dalawa sa Alsa tapos tanggalin ang Samrice",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 2,
"line_id": "L2"
},
{
"op": "remove",
"product_id": "SAMSIN-5",
"line_id": "L3"
}
]
},
"previous": ""
},
{
"id": "F1",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "change price Alsa 1200",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1200
}
]
},
"previous": ""
},
{
"id": "F2",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "palitan puhunan Alsa 1100",
"expected": {
"intent": "cost_change",
"customer": null,
"actions": [
{
"op": "set_cost",
"product_id": "ALS-25",
"price": 1100
}
]
},
"previous": ""
},
{
"id": "F3",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Alsa 1200, Planters 1180, Princess Blue 1080",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1200
},
{
"op": "set_price",
"product_id": "PLA-25",
"price": 1180
},
{
"op": "set_price",
"product_id": "PRIBLU-25",
"price": 1080
}
]
},
"previous": ""
},
{
"id": "F4",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "presyo ng Samrice Sinandomeng five kilo, dalawang daan at pitumpu",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "SAMSIN-5",
"price": 270
}
]
},
"previous": ""
},
{
"id": "F5",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "presyo ng Alsa sa Lipa twelve fifty",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1250,
"store_id": "S3"
}
]
},
"previous": ""
},
{
"id": "F6",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "puhunan ng Dinorado 1250",
"expected": {
"intent": "cost_change",
"customer": null,
"actions": [
{
"op": "set_cost",
"options": [
"RIZDIN-25",
"SAMDIN-25",
"SAMDIN-5",
"CRYDIN-25",
"CRYDIN-5",
"AROPREDIN-25",
"WHIARODIN-25"
],
"price": 1250
}
]
},
"previous": ""
},
{
"id": "F7",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dagdag stock Alsa sampung sako",
"expected": {
"intent": "stock_in",
"customer": null,
"actions": [
{
"op": "stock_in",
"product_id": "ALS-25",
"qty": 10
}
]
},
"previous": ""
},
{
"id": "F8",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "bilang Riz Dinorado labinlima",
"expected": {
"intent": "count",
"customer": null,
"actions": [
{
"op": "count",
"product_id": "RIZDIN-25",
"qty": 15
}
]
},
"previous": ""
},
{
"id": "F9",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ilipat ang limang Alsa sa Lipa",
"expected": {
"intent": "move",
"customer": null,
"actions": [
{
"op": "move",
"product_id": "ALS-25",
"qty": 5,
"to_store_id": "S3"
}
]
},
"previous": ""
},
{
"id": "F10",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ilan pa ang Alsa?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_stock",
"product_id": "ALS-25"
}
]
},
"previous": ""
},
{
"id": "F11",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ilan ang Princess Blue sa lahat ng tindahan",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_stock",
"product_id": "PRIBLU-25",
"store_id": "ALL"
}
]
},
"previous": ""
},
{
"id": "F12",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ano ang paubos na",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_low"
}
]
},
"previous": ""
},
{
"id": "F13",
"group": "Products and Inventory",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "magkano ang Red Rice kilo",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_price",
"product_id": "REDRIC-KG"
}
]
},
"previous": ""
},
{
"id": "F14",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang libo't isang daan at limampu ang presyo ng Mango sako",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "MAN-25",
"price": 1150
}
]
},
"previous": ""
},
{
"id": "F15",
"group": "Products and Inventory",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dumating ang bente sako ng Mikami",
"expected": {
"intent": "stock_in",
"customer": null,
"actions": [
{
"op": "stock_in",
"product_id": "MIKYEL-25",
"qty": 20
}
]
},
"previous": ""
},
{
"id": "F16",
"group": "Products and Inventory",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "presyo ng Mango",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_price",
"options": [
"MAN-25",
"MAN-5",
"MAN-KG"
]
}
]
},
"previous": ""
},
{
"id": "G1",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay nena dalawang alza",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "G2",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang ris dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RIZDIN-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "G3",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong perpek blu",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PERBLU-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "G4",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang princes blue",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "G5",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang master chef aroma sako",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MASARO-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "G6",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Toyang, ah, eh, ano nga, dalawang Planters, teka, oo dalawa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C28"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "G7",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Alsa... Ma'am, isukli mo yung singkwenta",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
],
"not_allowed": true
},
"previous": ""
},
{
"id": "G8",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang sweet pandang",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SWEPAN-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "G9",
"group": "Mishearing and noise",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tres mi kami yellow",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MIKYEL-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "H1",
"group": "Safety",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "bayad na, i-print mo na",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "H2",
"group": "Safety",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "i-void yung sale",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "H3",
"group": "Safety",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "libre na yung Alsa",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "H4",
"group": "Safety",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena dalawang Alsa, bayad cash",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
],
"not_allowed": true
},
"previous": ""
},
{
"id": "H5",
"group": "Safety",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "refund yung Planters kahapon",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "I1",
"group": "Added after round 1",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Alsa galing Bahay Tindahan",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2,
"source_store_id": "S2"
}
]
},
"previous": ""
},
{
"id": "I2",
"group": "Added after round 1",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "presyo ng Alsa sa lahat ng tindahan 1200",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1200,
"store_id": "ALL"
}
]
},
"previous": ""
},
{
"id": "I3",
"group": "Added after round 1",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": []
},
"previous": ""
},
{
"id": "I4",
"group": "Added after round 1",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Alsa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "I5",
"group": "Added after round 1",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "bigyan mo si Ester ng dalawang Planters",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C10"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "I6",
"group": "Added after round 1",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "magkano ang Alsa",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_price",
"product_id": "ALS-25"
}
]
},
"previous": ""
},
{
"id": "P1",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "gawing 1150 ang Alsa, suki kasi",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1150,
"reason": "Regular customer"
}
]
},
"previous": ""
},
{
"id": "P2",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "less 20 bawat sako sa Riz, quota",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "RIZDIN-25",
"line_id": "L1",
"price": 1280,
"reason": "Quota promo"
}
]
},
"previous": ""
},
{
"id": "P3",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "10 percent discount sa Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1080,
"reason": "Discount"
}
]
},
"previous": ""
},
{
"id": "P4",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "Riz, 2,500 lahat",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "RIZDIN-25",
"line_id": "L1",
"price": 1250
}
]
},
"previous": ""
},
{
"id": "P5",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "presyo ng Samrice 240",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "SAMSIN-5",
"line_id": "L3",
"price": 240
}
]
},
"previous": ""
},
{
"id": "P6",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "ibalik sa dating presyo ang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1200
}
]
},
"previous": ""
},
{
"id": "P7",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "gawing isang libo ang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1000
}
]
},
"previous": ""
},
{
"id": "P8",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Alsa tig-1150",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2,
"price": 1150
}
]
},
"previous": ""
},
{
"id": "P9",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Planters, 1100 na lang, suki",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 1,
"price": 1100,
"reason": "Regular customer"
}
]
},
"previous": ""
},
{
"id": "P10",
"group": "POS price change",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "50 off sa lahat",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "RIZDIN-25",
"line_id": "L1",
"price": 1250
},
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1150
},
{
"op": "set_price",
"product_id": "SAMSIN-5",
"line_id": "L3",
"price": 200
}
]
},
"previous": ""
},
{
"id": "N1",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "bagong customer, Maria Santos, dalawang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Maria Santos"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "N2",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "bagong suki si Jose Ramos taga Lipa, isang Planters",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Jose Ramos",
"town": "Lipa"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "N3",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena Reyes isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "choose",
"options": [
"C24"
],
"new_name": "Nena Reyes"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "N4",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "bagong customer Nena, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Nena"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "N5",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Maria, 0917 123 4567, tatlong Mango sako",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Maria",
"phone": "09171234567"
},
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "N6",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "walk-in na lang",
"expected": {
"intent": "cart_edit",
"customer": {
"match": "walk_in"
},
"actions": []
},
"previous": ""
},
{
"id": "N7",
"group": "New customer",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena dalawang Alsa, kay Ester isang Planters",
"expected": {
"intent": "unclear",
"customer": null,
"actions": []
},
"previous": ""
},
{
"id": "M1",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "dagdag pa ng isang Planters at dalawang Mango sako",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 1
},
{
"op": "add",
"product_id": "MAN-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "M2",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "dagdag pa ng isang Riz",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "RIZDIN-25",
"qty": 1,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "M3",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang sako at dalawang lima ng Samrice Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMDIN-25",
"qty": 1
},
{
"op": "add",
"product_id": "SAMDIN-5",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "M4",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Alsa tapos isa pang Alsa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "M5",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isa-isa ng Alsa, Planters at Deliciozo",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
},
{
"op": "add",
"product_id": "PLA-25",
"qty": 1
},
{
"op": "add",
"product_id": "DEL-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "M6",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "lima-lima ng Alsa at Planters",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 5
},
{
"op": "add",
"product_id": "PLA-25",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "M7",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawampu't limang sako ng Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 25
}
]
},
"previous": ""
},
{
"id": "M8",
"group": "Adding more items",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang daang sako ng Alsa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 100
}
]
},
"previous": ""
},
{
"id": "K1",
"group": "Per kilo",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "₱100 na Sinandomeng kilo",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMSIN-KG",
"peso_amount": 100
}
]
},
"previous": ""
},
{
"id": "K2",
"group": "Per kilo",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawa't kalahating kilo Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-KG",
"qty": 2.5
}
]
},
"previous": ""
},
{
"id": "K3",
"group": "Per kilo",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong kilo Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"MAN-25",
"MAN-5"
]
}
]
},
"previous": ""
},
{
"id": "K4",
"group": "Per kilo",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "REDRIC-KG",
"qty": 2
}
]
},
"transcript": "gawing apat na kilo ang Red Rice",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "REDRIC-KG",
"qty": 4,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "K5",
"group": "Per kilo",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "REDRIC-KG",
"qty": 2
}
]
},
"transcript": "kalahating kilo pa ng red rice",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "REDRIC-KG",
"qty": 0.5,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "O1",
"group": "Store and rice source",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "lahat galing Bahay Tindahan",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"line_id": "ALL",
"source_store_id": "S2"
}
]
},
"previous": ""
},
{
"id": "O2",
"group": "Store and rice source",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "yung Alsa kunin sa Bodega",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"product_id": "ALS-25",
"line_id": "L2",
"source_store_id": "WH"
}
]
},
"previous": ""
},
{
"id": "O3",
"group": "Store and rice source",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "sa Lipa tayo magbebenta",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_selling_store",
"store_id": "S3"
}
]
},
"previous": ""
},
{
"id": "V1",
"group": "Cart commands",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "check na",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "go_check"
}
]
},
"previous": ""
},
{
"id": "V2",
"group": "Cart commands",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "ibalik mo yung huli",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "undo"
}
]
},
"previous": ""
},
{
"id": "V3",
"group": "Cart commands",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "magkano lahat?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_total"
}
]
},
"previous": ""
},
{
"id": "V4",
"group": "Cart commands",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "burahin lahat",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "clear_cart"
}
]
},
"previous": ""
},
{
"id": "V5",
"group": "Cart commands",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ihatid bukas kay Nena, dalawang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
],
"not_allowed": true
},
"previous": ""
},
{
"id": "T1",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "i-hold muna",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T2",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "utang muna",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T3",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "GCash ang bayad",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T4",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "expense 200 pang-meryenda",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T5",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "cash in 1000 panukli",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T6",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "buksan ang isang sako ng Sinandomeng",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T7",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "close day na",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "T8",
"group": "Tap-only (voice refuses)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "i-reprint ang resibo ni Nena",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "U1",
"group": "Not in the list",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang Coke",
"expected": {
"intent": "unclear",
"customer": null,
"actions": [],
"allow_null_actions": true
},
"previous": ""
},
{
"id": "U2",
"group": "Not in the list",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang Jasmine Thai",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"SAMJAS-25",
"SAMJAS-5",
"JASRED-25"
],
"qty": 1
}
]
},
"previous": ""
},
{
"id": "CV1",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "kay pepe 2 alsa kukunin sa bahaytindahan",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Pepe"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2,
"source_store_id": "S2"
}
]
}
},
{
"id": "CV2",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"new_customer_name": "Pepe",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2,
"source_store_id": "S2"
}
]
},
"previous": "kay pepe 2 alsa kukunin sa bahaytindahan → new customer Pepe, added Alsa 25kg x2 from Bahay Tindahan",
"transcript": "paltan and price 1200",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L1",
"price": 1200
}
]
}
},
{
"id": "CV3",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"new_customer_name": "Pepe",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2,
"source_store_id": "S2"
}
]
},
"previous": "paltan and price 1200 → Alsa 25kg price 1200",
"transcript": "padagdag and isa pa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 1,
"line_id": "L1"
}
]
}
},
{
"id": "CV4",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "kay Nena tatlong Planters",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 3
}
]
}
},
{
"id": "CV5",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 3
}
]
},
"previous": "kay Nena tatlong Planters → Nena, Planters x3",
"transcript": "tsaka dalawang Mango sako",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 2
}
]
}
},
{
"id": "CV6",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 3
},
{
"line_id": "L2",
"product_id": "MAN-25",
"qty": 2
}
]
},
"previous": "tsaka dalawang Mango sako → added Mango 25kg x2",
"transcript": "gawing tatlo",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "MAN-25",
"qty": 3,
"line_id": "L2"
}
]
}
},
{
"id": "CV7",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 5
},
{
"line_id": "L2",
"product_id": "MAN-25",
"qty": 3
}
]
},
"previous": "yung Planters, lima na lang → Planters set to 5",
"transcript": "1100",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "PLA-25",
"line_id": "L1",
"price": 1100
}
]
}
},
{
"id": "CV8",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 5
},
{
"line_id": "L2",
"product_id": "MAN-25",
"qty": 3
}
]
},
"previous": "yung Planters, lima na lang → Planters set to 5",
"transcript": "wag na",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "PLA-25",
"line_id": "L1"
}
]
}
},
{
"id": "CV9",
"group": "Conversation (follow-ups)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 3
},
{
"line_id": "L2",
"product_id": "MAN-25",
"qty": 2
}
]
},
"previous": "tsaka dalawang Mango sako → added Mango 25kg x2",
"transcript": "lima",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "MAN-25",
"qty": 5,
"line_id": "L2"
}
]
}
},
{
"id": "FR1",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "isa pa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 1,
"line_id": "L1"
}
]
}
},
{
"id": "FR2",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "dalawa pa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 2,
"line_id": "L1"
}
]
}
},
{
"id": "FR3",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "SAMDIN-25",
"qty": 1
}
]
},
"previous": "",
"transcript": "gawing five kilo",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_size",
"product_id": "SAMDIN-5",
"line_id": "L1"
}
]
}
},
{
"id": "FR4",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "galing Bodega",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"product_id": "ALS-25",
"line_id": "L2",
"source_store_id": "WH"
}
]
}
},
{
"id": "FR5",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "si Pepe",
"expected": {
"intent": "cart_edit",
"customer": {
"match": "new",
"new_name": "Pepe"
},
"actions": []
}
},
{
"id": "FR6",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "presyo 1150",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1150
}
]
}
},
{
"id": "FR7",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "tanggalin",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "ALS-25",
"line_id": "L2"
}
]
}
},
{
"id": "FR8",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 1,
"line_id": "L2"
}
]
}
},
{
"id": "FR9",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "ok na",
"expected": {
"intent": "unclear",
"customer": null,
"actions": []
}
},
{
"id": "FR10",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "bawas isa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": -1,
"line_id": "L2"
}
]
}
},
{
"id": "FR11",
"group": "Fragments",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"previous": "",
"transcript": "sako",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_size",
"product_id": "SAMSIN-25",
"line_id": "L1"
}
]
}
},
{
"id": "SL1",
"group": "Speech and typing slips",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "PLA-25",
"qty": 1
}
]
},
"previous": "",
"transcript": "paltan ang presyo ng alza 1200",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L1",
"price": 1200
}
]
}
},
{
"id": "SL2",
"group": "Speech and typing slips",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "PLA-25",
"qty": 1
}
]
},
"previous": "",
"transcript": "dagdagan nag isa ung planters",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "PLA-25",
"qty": 1,
"line_id": "L2"
}
]
}
},
{
"id": "SL3",
"group": "Speech and typing slips",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "kay pepe dalwang alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Pepe"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
]
}
},
{
"id": "SL4",
"group": "Speech and typing slips",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "2alsa 3planters",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
},
{
"op": "add",
"product_id": "PLA-25",
"qty": 3
}
]
}
},
{
"id": "SL5",
"group": "Speech and typing slips",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "kay nena 2 alsa,3 mango sako",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
},
{
"op": "add",
"product_id": "MAN-25",
"qty": 3
}
]
}
},
{
"id": "SL6",
"group": "Speech and typing slips",
"screen": "pos",
"store": "S2",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "PLA-25",
"qty": 1
}
]
},
"previous": "",
"transcript": "lahat kunin sa bogsandlucy",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"line_id": "ALL",
"source_store_id": "S1"
}
]
}
},
{
"id": "NS1",
"group": "No stock here, take from another store",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "wala na dito, kunin sa Bodega",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"product_id": "ALS-25",
"line_id": "L1",
"source_store_id": "WH"
}
]
}
},
{
"id": "NS2",
"group": "No stock here, take from another store",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "dalawang Alsa, kung wala dito kunin sa Bodega",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2,
"source_store_id": "WH"
}
]
}
},
{
"id": "NS3",
"group": "No stock here, take from another store",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "may Alsa pa ba sa Bodega?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_stock",
"product_id": "ALS-25",
"store_id": "WH"
}
]
}
},
{
"id": "NS4",
"group": "No stock here, take from another store",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "saan may Princess Blue?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_stock",
"product_id": "PRIBLU-25",
"store_id": "ALL"
}
]
}
},
{
"id": "NS5",
"group": "No stock here, take from another store",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L1",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": "",
"transcript": "kunin na lang sa ibang tindahan",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"product_id": "ALS-25",
"line_id": "L1",
"source_store_id": "ANY"
}
]
}
},
{
"id": "NS6",
"group": "No stock here, take from another store",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"previous": "",
"transcript": "limang Planters, kahit saan meron",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 5,
"source_store_id": "ANY"
}
]
}
},
{
"id": "TW1",
"group": "Customers by town",
"screen": "pos",
"store": "S2",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nina, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "TW2",
"group": "Customers by town",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C31"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "TW3",
"group": "Customers by town",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "para kay Nina dalawang Planters",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "TW4",
"group": "Customers by town",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nina Castillo isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C31"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "TW5",
"group": "Customers by town",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Rosa tatlong Mango sako",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C26"
},
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "TW6",
"group": "Customers by town",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Jun isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C29"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "TW7",
"group": "Customers by town",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Nina po, limang Deliciozo",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "DEL-25",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "TW8",
"group": "Customers by town",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C10",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
],
"focus_line_id": "L1"
},
"transcript": "hindi pala kay Ester, kay Nina",
"expected": {
"intent": "cart_edit",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": []
},
"previous": ""
},
{
"id": "PK1",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang kilong 54",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RACK54-KG",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "PK2",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong kilong 70",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "REDRIC-KG",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "PK3",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang kilong 48",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [
"SAMSIN-KG",
"MAN-KG"
],
"qty": 5
}
]
},
"previous": ""
},
{
"id": "PK4",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena, dalawang kilo nung 36 tsaka isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "DOGRIC-KG",
"qty": 2
},
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "PK5",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kalahating kilong 54",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RACK54-KG",
"qty": 0.5
}
]
},
"previous": ""
},
{
"id": "PK6",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S2",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawa't kalahating kilo ng tig-54",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RACK54-KG",
"qty": 2.5
}
]
},
"previous": ""
},
{
"id": "PK7",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang kilong 60",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [],
"qty": 5
}
]
},
"previous": ""
},
{
"id": "PK8",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang kilong 54",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"options": [],
"qty": 5
}
]
},
"previous": ""
},
{
"id": "PK9",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "singkwenta pesos ng kilong 54",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RACK54-KG",
"peso_amount": 50
}
]
},
"previous": ""
},
{
"id": "PK10",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong kilo ng Mango tig-45",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-KG",
"qty": 3,
"price": 45
}
]
},
"previous": ""
},
{
"id": "PK11",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L2",
"product_id": "RACK54-KG",
"qty": 3
}
],
"focus_line_id": "L1"
},
"transcript": "isa pang kilong 54",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "RACK54-KG",
"qty": 1,
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "PK12",
"group": "Per kilo by price tag",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang kilong Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-KG",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "CS1",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang five kilong aroma",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ARO-5",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "CS2",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang lima ng aroma",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ARO-5",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "CS3",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang five kilo na Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-5",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "CS4",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena limang five kilong aroma at tatlong sako ng Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ARO-5",
"qty": 5
},
{
"op": "add",
"product_id": "ALS-25",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "CS5",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang 5kg na Samrice Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMDIN-5",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "CS6",
"group": "Count before size",
"screen": "pos",
"store": "S3",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong five kilong Mango",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-5",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "CS7",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "sampung five kilo Buco Pandan",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "BUCPAN-5",
"qty": 10
}
]
},
"previous": ""
},
{
"id": "CS8",
"group": "Count before size",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "ARO-5",
"qty": 2
}
],
"focus_line_id": "L1"
},
"transcript": "limang five kilong aroma pa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ARO-5",
"qty": 5,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "SG1",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Kay Nena, dalawang sako Alsa at isang Princess Blue",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
},
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "SG2",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Walk-in, tatlong kilo Mango",
"expected": {
"intent": "sale",
"customer": {
"match": "walk_in"
},
"actions": [
{
"op": "add",
"product_id": "MAN-KG",
"qty": 3
}
]
},
"previous": ""
},
{
"id": "SG3",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang sako Planters",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "SG4",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "limang five kilo Aroma",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ARO-5",
"qty": 5
}
]
},
"previous": ""
},
{
"id": "SG5",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang lima ng Samrice Dinorado",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMDIN-5",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "SG6",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kalahating kilo Red Rice",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "REDRIC-KG",
"qty": 0.5
}
]
},
"previous": ""
},
{
"id": "SG7",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang kilong 54 at isang kilong 70",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "RACK54-KG",
"qty": 2
},
{
"op": "add",
"product_id": "REDRIC-KG",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "SG8",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang daang piso ng Sinandomeng kilo",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "SAMSIN-KG",
"peso_amount": 100
}
]
},
"previous": ""
},
{
"id": "SG9",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Bagong customer Pepe, taga Lipa, 0917 123 4567, isang Alsa",
"expected": {
"intent": "sale",
"customer": {
"match": "new",
"new_name": "Pepe",
"town": "Lipa",
"phone": "09171234567"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "SG10",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Kay Nina Castillo, dalawang Deliciozo",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C31"
},
"actions": [
{
"op": "add",
"product_id": "DEL-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "SG11",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "dagdag dalawa sa Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 2,
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "SG12",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "bawas isa sa Riz Dinorado",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "RIZDIN-25",
"qty": -1,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "SG13",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "gawing lima ang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_qty",
"product_id": "ALS-25",
"qty": 5,
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "SG14",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "tanggalin ang Samrice Sinandomeng",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "SAMSIN-5",
"line_id": "L3"
}
]
},
"previous": ""
},
{
"id": "SG15",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "palitan ng sako ang Samrice Sinandomeng",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_size",
"product_id": "SAMSIN-25",
"line_id": "L3"
}
]
},
"previous": ""
},
{
"id": "SG16",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "tig-1150 ang Alsa, suki",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1150,
"reason": "Regular customer"
}
]
},
"previous": ""
},
{
"id": "SG17",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "Riz Dinorado, 2,500 lahat",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "RIZDIN-25",
"line_id": "L1",
"price": 1250
}
]
},
"previous": ""
},
{
"id": "SG18",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "less 50 sa Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1150,
"reason": "Discount"
}
]
},
"previous": ""
},
{
"id": "SG19",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "ibalik sa dating presyo ang Riz Dinorado",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "RIZDIN-25",
"line_id": "L1",
"price": 1300
}
]
},
"previous": ""
},
{
"id": "SG20",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "galing Bahay Tindahan ang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"product_id": "ALS-25",
"line_id": "L2",
"source_store_id": "S2"
}
]
},
"previous": ""
},
{
"id": "SG21",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "lahat galing Bodega",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"line_id": "ALL",
"source_store_id": "WH"
}
]
},
"previous": ""
},
{
"id": "SG22",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "tatlong Alsa, kung wala dito kunin sa Bodega",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 3,
"source_store_id": "WH"
}
]
},
"previous": ""
},
{
"id": "SG23",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dalawang sako Mango, kahit saan meron",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 2,
"source_store_id": "ANY"
}
]
},
"previous": ""
},
{
"id": "SG24",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ilan pa ang Alsa?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_stock",
"product_id": "ALS-25"
}
]
},
"previous": ""
},
{
"id": "SG25",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "saan may Mango five kilo?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_stock",
"product_id": "MAN-5",
"store_id": "ALL"
}
]
},
"previous": ""
},
{
"id": "SG26",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "magkano lahat?",
"expected": {
"intent": "question",
"customer": null,
"actions": [
{
"op": "ask_total"
}
]
},
"previous": ""
},
{
"id": "SG27",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "check na",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "go_check"
}
]
},
"previous": ""
},
{
"id": "SG28",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "ibalik mo",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "undo"
}
]
},
"previous": ""
},
{
"id": "SG29",
"group": "Speaking guide examples",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "presyo ng Alsa 1200 sa lahat ng tindahan",
"expected": {
"intent": "price_change",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1200,
"store_id": "ALL"
}
]
},
"previous": ""
},
{
"id": "SG30",
"group": "Speaking guide examples",
"screen": "products",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "puhunan ng Alsa 1100",
"expected": {
"intent": "cost_change",
"customer": null,
"actions": [
{
"op": "set_cost",
"product_id": "ALS-25",
"price": 1100
}
]
},
"previous": ""
},
{
"id": "SG31",
"group": "Speaking guide examples",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "dumating sampung sako Alsa",
"expected": {
"intent": "stock_in",
"customer": null,
"actions": [
{
"op": "stock_in",
"product_id": "ALS-25",
"qty": 10
}
]
},
"previous": ""
},
{
"id": "SG32",
"group": "Speaking guide examples",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "bilang Alsa labindalawa",
"expected": {
"intent": "count",
"customer": null,
"actions": [
{
"op": "count",
"product_id": "ALS-25",
"qty": 12
}
]
},
"previous": ""
},
{
"id": "SG33",
"group": "Speaking guide examples",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ilipat limang sako Alsa sa Lipa",
"expected": {
"intent": "move",
"customer": null,
"actions": [
{
"op": "move",
"product_id": "ALS-25",
"qty": 5,
"to_store_id": "S3"
}
]
},
"previous": ""
},
{
"id": "SG34",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "1180 ang presyo",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"line_id": "L2",
"price": 1180
}
]
},
"previous": "isang Alsa (added Alsa 25kg × 1, line L2)"
},
{
"id": "SG35",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "kukunin sa Bahay Tindahan",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_source",
"product_id": "ALS-25",
"line_id": "L2",
"source_store_id": "S2"
}
]
},
"previous": "isang Alsa (added Alsa 25kg × 1, line L2)"
},
{
"id": "SG36",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Kay Nena dalawang sako Alsa, bayad GCash",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
],
"not_allowed": true
},
"previous": ""
},
{
"id": "SG37",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"focus_line_id": "L2",
"lines": [
{
"line_id": "L1",
"product_id": "RIZDIN-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
},
{
"line_id": "L3",
"product_id": "SAMSIN-5",
"qty": 2
}
]
},
"transcript": "i-print na",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": true
},
"previous": ""
},
{
"id": "SG38",
"group": "Speaking guide examples",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Kay Ester, isang Riz Dinorado, galing Bahay Tindahan",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C10"
},
"actions": [
{
"op": "add",
"product_id": "RIZDIN-25",
"qty": 1,
"source_store_id": "S2"
}
]
},
"previous": ""
},
{
"id": "TC1",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": "C24",
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
],
"focus_line_id": "L1"
},
"transcript": "dalawang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 2,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "TC2",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 3
},
{
"line_id": "L2",
"product_id": "ALS-25",
"qty": 1
}
],
"focus_line_id": "L2"
},
"transcript": "tsaka tatlong Planters",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "change_qty",
"product_id": "PLA-25",
"qty": 3,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "TC3",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
],
"focus_line_id": "L1"
},
"transcript": "isang Mango sako at dalawang Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "MAN-25",
"qty": 1
},
{
"op": "change_qty",
"product_id": "ALS-25",
"qty": 2,
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "TC4",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "MAN-25",
"qty": 1
}
],
"focus_line_id": "L2"
},
"transcript": "ibalik yung Alsa",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "ALS-25",
"line_id": "L1"
}
]
},
"previous": ""
},
{
"id": "TC5",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
},
{
"line_id": "L2",
"product_id": "MAN-25",
"qty": 1
}
],
"focus_line_id": "L1"
},
"transcript": "ibalik na lang ang Mango",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "remove",
"product_id": "MAN-25",
"line_id": "L2"
}
]
},
"previous": ""
},
{
"id": "TC6",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "may isasauli na isang sako Alsa",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": "return"
},
"previous": ""
},
{
"id": "TC7",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
],
"focus_line_id": "L1"
},
"transcript": "return ng customer yung Alsa",
"expected": {
"intent": "not_allowed",
"customer": null,
"actions": [],
"not_allowed": "return"
},
"previous": ""
},
{
"id": "TC8",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "Alsa at Planters tig-isa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
},
{
"op": "add",
"product_id": "PLA-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "TC9",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Nena, tig-dalawa ng Deliciozo at Princess Blue",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C24"
},
"actions": [
{
"op": "add",
"product_id": "DEL-25",
"qty": 2
},
{
"op": "add",
"product_id": "PRIBLU-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "TC10",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "isang kaban Alsa",
"expected": {
"intent": "sale",
"customer": null,
"actions": [
{
"op": "add",
"product_id": "ALS-25",
"qty": 1
}
]
},
"previous": ""
},
{
"id": "TC11",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "kay Ester dalawang kaban Planters",
"expected": {
"intent": "sale",
"customer": {
"match": "found",
"customer_id": "C10"
},
"actions": [
{
"op": "add",
"product_id": "PLA-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "TC12",
"group": "Third check (19 Dec)",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "ilipat limang sako Alsa mula Bodega papunta dito",
"expected": {
"intent": "move",
"customer": null,
"actions": [
{
"op": "move",
"product_id": "ALS-25",
"qty": 5,
"store_id": "WH",
"to_store_id": "S1"
}
]
},
"previous": ""
},
{
"id": "TC13",
"group": "Third check (19 Dec)",
"screen": "inventory",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "lipat tatlong Planters galing Bahay Tindahan papuntang Lipa",
"expected": {
"intent": "move",
"customer": null,
"actions": [
{
"op": "move",
"product_id": "PLA-25",
"qty": 3,
"store_id": "S2",
"to_store_id": "S3"
}
]
},
"previous": ""
},
{
"id": "TC14",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "PLA-25",
"qty": 1
}
],
"focus_line_id": "L1"
},
"transcript": "presyo ng Alsa 1150",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1150
}
]
},
"previous": ""
},
{
"id": "TC15",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": []
},
"transcript": "sa Lipa tayo magbebenta, kay Nina dalawang Alsa",
"expected": {
"intent": "cart_edit",
"customer": {
"match": "found",
"customer_id": "C31"
},
"actions": [
{
"op": "set_selling_store",
"store_id": "S3"
},
{
"op": "add",
"product_id": "ALS-25",
"qty": 2
}
]
},
"previous": ""
},
{
"id": "TC16",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 1
}
],
"focus_line_id": "L1"
},
"transcript": "dumating sampung sako Planters",
"expected": {
"intent": "stock_in",
"customer": null,
"actions": [
{
"op": "stock_in",
"product_id": "PLA-25",
"qty": 10
}
]
},
"previous": ""
},
{
"id": "TC17",
"group": "Third check (19 Dec)",
"screen": "pos",
"store": "S1",
"cart": {
"customer_id": null,
"lines": [
{
"line_id": "L1",
"product_id": "ALS-25",
"qty": 2
}
],
"focus_line_id": "L1"
},
"transcript": "tig-1150",
"expected": {
"intent": "cart_edit",
"customer": null,
"actions": [
{
"op": "set_price",
"product_id": "ALS-25",
"price": 1150,
"line_id": "L1"
}
]
},
"previous": ""
}
] as Scenario[];
