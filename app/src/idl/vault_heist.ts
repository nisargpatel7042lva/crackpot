/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/vault_heist.json`.
 */
export type VaultHeist = {
  "address": "CHsJB2rZ9jg6cRxvgNusj4oRJVW2FDNJtEjfmDEf6i8",
  "metadata": {
    "name": "vaultHeist",
    "version": "0.1.0",
    "spec": "0.1.0"
  },
  "instructions": [
    {
      "name": "abortVault",
      "docs": [
        "ER. Calls off a game that has not started: while the vault is opening (Setup) or waiting in",
        "the lobby. The host any time; anyone once the VRF has been silent or",
        "the lobby has timed out (see `expire_vault`). Every seat and the seed are refunded at settlement."
      ],
      "discriminator": [
        13,
        175,
        202,
        161,
        15,
        16,
        239,
        227
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "callbackSecret",
      "docs": [
        "VRF callback. Writes the code into the private Secret and opens the LOBBY. The clock does not",
        "run yet: friends join, then the host calls `start_game`."
      ],
      "discriminator": [
        145,
        36,
        223,
        166,
        110,
        37,
        33,
        208
      ],
      "accounts": [
        {
          "name": "vrfProgramIdentity",
          "signer": true,
          "address": "D1KA9Fo9Dm4WfTW92F91aC4qpnvkxEDCG1HJvtnDPchs"
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "secret"
          ]
        },
        {
          "name": "secret",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "randomness",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "closeSeat",
      "docs": [
        "Base. Gives back a seat that never joined a vault's roster (it was never delegated, or it",
        "was pulled out with `exit_seat`). Registered seats are refunded by `settle_vault` instead."
      ],
      "discriminator": [
        51,
        77,
        100,
        197,
        42,
        185,
        7,
        225
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true,
          "relations": [
            "seat"
          ]
        },
        {
          "name": "seat",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "createVault",
      "docs": [
        "Base. Stakes the seed into a new vault and creates its (empty) secret. Both accounts are",
        "pre-funded with the rent of the ER-local permission each will get after delegation."
      ],
      "discriminator": [
        29,
        237,
        247,
        208,
        193,
        82,
        54,
        135
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              },
              {
                "kind": "arg",
                "path": "vaultId"
              }
            ]
          }
        },
        {
          "name": "secret",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  99,
                  114,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "vaultId",
          "type": "u64"
        },
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "vaultParams"
            }
          }
        }
      ]
    },
    {
      "name": "delegateSeat",
      "docs": [
        "Base. Hands a seat to the TEE validator (pinned via remaining_accounts[0])."
      ],
      "discriminator": [
        53,
        85,
        50,
        81,
        161,
        68,
        71,
        212
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault"
        },
        {
          "name": "bufferSeat",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "seat"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                2,
                228,
                117,
                238,
                189,
                160,
                52,
                17,
                16,
                131,
                58,
                137,
                125,
                78,
                55,
                40,
                251,
                132,
                49,
                83,
                237,
                255,
                15,
                36,
                190,
                81,
                62,
                250,
                188,
                243,
                92,
                69
              ]
            }
          }
        },
        {
          "name": "delegationRecordSeat",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "seat"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataSeat",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "seat"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "seat",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  97,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "account",
                "path": "payer"
              }
            ]
          }
        },
        {
          "name": "ownerProgram",
          "address": "CHsJB2rZ9jg6cRxvgNusj4oRJVW2FDNJtEjfmDEf6i8"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "delegateVault",
      "docs": [
        "Base. Hands the vault and its secret to the TEE validator (pinned via remaining_accounts[0])."
      ],
      "discriminator": [
        166,
        89,
        17,
        247,
        90,
        45,
        115,
        224
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "bufferVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                2,
                228,
                117,
                238,
                189,
                160,
                52,
                17,
                16,
                131,
                58,
                137,
                125,
                78,
                55,
                40,
                251,
                132,
                49,
                83,
                237,
                255,
                15,
                36,
                190,
                81,
                62,
                250,
                188,
                243,
                92,
                69
              ]
            }
          }
        },
        {
          "name": "delegationRecordVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              },
              {
                "kind": "arg",
                "path": "vaultId"
              }
            ]
          }
        },
        {
          "name": "bufferSecret",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "secret"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                2,
                228,
                117,
                238,
                189,
                160,
                52,
                17,
                16,
                131,
                58,
                137,
                125,
                78,
                55,
                40,
                251,
                132,
                49,
                83,
                237,
                255,
                15,
                36,
                190,
                81,
                62,
                250,
                188,
                243,
                92,
                69
              ]
            }
          }
        },
        {
          "name": "delegationRecordSecret",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "secret"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataSecret",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "secret"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "secret",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  99,
                  114,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              }
            ]
          }
        },
        {
          "name": "ownerProgram",
          "address": "CHsJB2rZ9jg6cRxvgNusj4oRJVW2FDNJtEjfmDEf6i8"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "vaultId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "endVault",
      "docs": [
        "ER. Once the vault is final: commits and undelegates it, its secret (now safe to publish)",
        "and every registered seat. Anyone can call it.",
        "remaining_accounts: every registered seat in roster order."
      ],
      "discriminator": [
        53,
        124,
        101,
        30,
        158,
        178,
        171,
        44
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "secret"
          ]
        },
        {
          "name": "secret",
          "writable": true
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "exitSeat",
      "docs": [
        "ER. Pulls a seat that was never registered back to the base layer, so its credit can be",
        "reclaimed with `close_seat`. Signed by the seat's session key."
      ],
      "discriminator": [
        45,
        153,
        182,
        140,
        130,
        221,
        95,
        157
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "seat",
          "writable": true
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "expireVault",
      "docs": [
        "ER. Closes a vault whose time is up (Active past `expires_at`), whose VRF never answered",
        "(Setup, SETUP_TIMEOUT_SECS after the request), or whose host never pressed Start (Lobby past",
        "its deadline: the game is called off and everyone is refunded). Needs no signer, so the",
        "rollup's scheduler can call it. Calling it when nothing is due is a harmless no-op."
      ],
      "discriminator": [
        234,
        65,
        198,
        211,
        60,
        48,
        139,
        108
      ],
      "accounts": [
        {
          "name": "vault",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "initSeatPermission",
      "docs": [
        "ER. Makes a seat's feedback private: only its session key can read it through the TEE.",
        "Idempotent; paid from the rent the seat was pre-funded with at join."
      ],
      "discriminator": [
        7,
        181,
        166,
        201,
        32,
        242,
        90,
        14
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "seat",
          "writable": true
        },
        {
          "name": "permission",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "seat"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permissionProgram",
          "address": "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initSecretPermission",
      "docs": [
        "ER. Locks the secret: private, with NO members. Must exist before `request_secret`, so the",
        "code can never land in an account that anyone could read. Idempotent; anyone can call it."
      ],
      "discriminator": [
        119,
        255,
        46,
        25,
        227,
        234,
        106,
        24
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "secret",
          "writable": true
        },
        {
          "name": "permission",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "secret"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permissionProgram",
          "address": "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initVaultPermission",
      "docs": [
        "ER. Gives the vault a public permission so every authenticated TEE client can read the pot.",
        "Idempotent; anyone can call it (no caller-chosen arguments)."
      ],
      "discriminator": [
        122,
        99,
        66,
        157,
        247,
        230,
        12,
        14
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "permission",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permissionProgram",
          "address": "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "joinVault",
      "docs": [
        "Base. Takes a wallet's guess credit and opens its seat. Works while the vault is already",
        "delegated: the vault's static settings are read from its (stale but intact) base copy.",
        "Send `delegate_seat` in the same transaction."
      ],
      "discriminator": [
        73,
        225,
        253,
        176,
        198,
        180,
        207,
        152
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "docs": [
            "delegated, so it cannot be an `Account<Vault>` here."
          ]
        },
        {
          "name": "session",
          "writable": true
        },
        {
          "name": "seat",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  97,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "account",
                "path": "player"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "sessionSigner",
          "type": "pubkey"
        },
        {
          "name": "depositLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "processUndelegation",
      "discriminator": [
        196,
        28,
        41,
        206,
        48,
        37,
        51,
        167
      ],
      "accounts": [
        {
          "name": "baseAccount",
          "writable": true
        },
        {
          "name": "buffer",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "baseAccount"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62
              ]
            }
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "accountSeeds",
          "type": {
            "vec": "bytes"
          }
        }
      ]
    },
    {
      "name": "registerSeat",
      "docs": [
        "ER. Adds a delegated seat to the vault's roster. Signed by the seat's session key."
      ],
      "discriminator": [
        170,
        215,
        245,
        64,
        6,
        252,
        41,
        116
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "seat"
          ]
        },
        {
          "name": "seat",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "requestSecret",
      "docs": [
        "ER. Asks the VRF oracle for the code. Refuses to run until the secret's permission exists."
      ],
      "discriminator": [
        113,
        70,
        219,
        232,
        54,
        221,
        143,
        111
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "secret"
          ]
        },
        {
          "name": "secret"
        },
        {
          "name": "secretPermission",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "secret"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "oracleQueue",
          "writable": true,
          "address": "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc"
        },
        {
          "name": "programIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "vrfProgram",
          "address": "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz"
        },
        {
          "name": "slotHashes",
          "address": "SysvarS1otHashes111111111111111111111111111"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "scheduleExpiry",
      "docs": [
        "ER. Hands the clock to the rollup's own scheduler: a crank that calls `expire_vault` every",
        "second until just after the vault's deadline, so an expired vault closes with nobody online.",
        "Anyone can schedule it once the vault is Active.",
        "",
        "The scheduled instruction carries no signer, which is what both the 1.x scheduler and the",
        "2.0 (Hydra) one accept. On 2.0 a `hydra-cranker` must be running for it to fire; until it",
        "is confirmed for the target rollup, treat the crank as a bonus and keep clients calling",
        "`expire_vault` themselves."
      ],
      "discriminator": [
        247,
        234,
        218,
        113,
        185,
        202,
        93,
        111
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "settleVault",
      "docs": [
        "Base. Once the vault is final and back on the base layer: sweeps every fee into the vault,",
        "pays out the pot, refunds each seat's unspent credit and closes the seats and the secret.",
        "remaining_accounts: every registered seat in roster order, then each seat's wallet."
      ],
      "discriminator": [
        43,
        37,
        36,
        63,
        170,
        246,
        191,
        230
      ],
      "accounts": [
        {
          "name": "caller",
          "docs": [
            "Anyone can trigger settlement."
          ],
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault.creator",
                "account": "vault"
              },
              {
                "kind": "account",
                "path": "vault.vaultId",
                "account": "vault"
              }
            ]
          },
          "relations": [
            "secret"
          ]
        },
        {
          "name": "secret",
          "writable": true
        },
        {
          "name": "creator",
          "writable": true,
          "relations": [
            "vault"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "startGame",
      "docs": [
        "ER. The host (the creator's wallet) starts the game: guessing opens and the clock runs for",
        "`duration_secs` from now. Only possible while the lobby is still open."
      ],
      "discriminator": [
        249,
        47,
        252,
        172,
        184,
        162,
        245,
        14
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "submitGuess",
      "docs": [
        "ER. One paid guess. Pays `fee_for(guesses so far)` from the seat's credit, scores the guess",
        "against the secret inside the TEE, and writes the black/white feedback to the seat's private",
        "history. The vault only learns the guess count and the best black-peg score so far."
      ],
      "discriminator": [
        61,
        124,
        32,
        227,
        64,
        198,
        252,
        3
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "secret",
            "seat"
          ]
        },
        {
          "name": "secret"
        },
        {
          "name": "seat",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "guess",
          "type": {
            "array": [
              "u8",
              8
            ]
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "seat",
      "discriminator": [
        90,
        228,
        22,
        90,
        162,
        86,
        173,
        26
      ]
    },
    {
      "name": "secret",
      "discriminator": [
        17,
        168,
        51,
        21,
        155,
        143,
        2,
        68
      ]
    },
    {
      "name": "vault",
      "discriminator": [
        211,
        8,
        232,
        43,
        2,
        152,
        117,
        119
      ]
    }
  ],
  "events": [
    {
      "name": "vaultSettled",
      "discriminator": [
        203,
        151,
        101,
        220,
        6,
        59,
        48,
        30
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "badParams",
      "msg": "Vault parameters are out of range"
    },
    {
      "code": 6001,
      "name": "tooEasy",
      "msg": "That code space is too small: a bot would crack it for free"
    },
    {
      "code": 6002,
      "name": "overflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6003,
      "name": "badVault",
      "msg": "Not a vault of this program"
    },
    {
      "code": 6004,
      "name": "depositTooSmall",
      "msg": "Deposit must cover at least one guess"
    },
    {
      "code": 6005,
      "name": "unknownSigner",
      "msg": "Signer is not this seat's session key"
    },
    {
      "code": 6006,
      "name": "notActive",
      "msg": "Vault is not accepting guesses"
    },
    {
      "code": 6007,
      "name": "notSetup",
      "msg": "Vault has already opened or closed"
    },
    {
      "code": 6008,
      "name": "timeUp",
      "msg": "The vault's clock has run out"
    },
    {
      "code": 6009,
      "name": "notSeated",
      "msg": "Seat is not on the vault's roster"
    },
    {
      "code": 6010,
      "name": "alreadySeated",
      "msg": "Seat is already on the roster"
    },
    {
      "code": 6011,
      "name": "seatInUse",
      "msg": "Seat is on a roster; it settles with the vault"
    },
    {
      "code": 6012,
      "name": "vaultFull",
      "msg": "Vault roster is full"
    },
    {
      "code": 6013,
      "name": "cooldown",
      "msg": "Wait a moment between guesses"
    },
    {
      "code": 6014,
      "name": "badGuess",
      "msg": "Guess has a symbol out of range or a dirty tail"
    },
    {
      "code": 6015,
      "name": "insufficientCredit",
      "msg": "Not enough prepaid credit for this guess"
    },
    {
      "code": 6016,
      "name": "badStatus",
      "msg": "Unknown vault status"
    },
    {
      "code": 6017,
      "name": "notFinal",
      "msg": "Vault is not final yet"
    },
    {
      "code": 6018,
      "name": "alreadySettled",
      "msg": "Vault is already settled"
    },
    {
      "code": 6019,
      "name": "badSeat",
      "msg": "Seat account does not match the roster"
    },
    {
      "code": 6020,
      "name": "feesMismatch",
      "msg": "Fee accounting does not match the pot"
    },
    {
      "code": 6021,
      "name": "secretNotLocked",
      "msg": "The secret has no permission yet; lock it before requesting randomness"
    },
    {
      "code": 6022,
      "name": "alreadyRequested",
      "msg": "Randomness already requested"
    },
    {
      "code": 6023,
      "name": "alreadyScheduled",
      "msg": "Expiry crank already scheduled"
    },
    {
      "code": 6024,
      "name": "notLobby",
      "msg": "The game is not waiting in the lobby"
    },
    {
      "code": 6025,
      "name": "lobbyOver",
      "msg": "The lobby timed out before the host started the game"
    },
    {
      "code": 6026,
      "name": "notHost",
      "msg": "Only the host can start or call off this game"
    }
  ],
  "types": [
    {
      "name": "guessRecord",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "guess",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "black",
            "type": "u8"
          },
          {
            "name": "white",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "seat",
      "docs": [
        "One wallet's place in one vault: its prepaid guess credit and its private feedback.",
        "Delegated to the TEE; readable only by the wallet's session key."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "session",
            "docs": [
              "Browser key that signs guesses inside the rollup."
            ],
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "registered",
            "type": "bool"
          },
          {
            "name": "index",
            "docs": [
              "Index in `Vault.seats`, or NOT_SEATED."
            ],
            "type": "u8"
          },
          {
            "name": "deposited",
            "docs": [
              "Credit the wallet prepaid on the base layer. Refunded at settlement, minus `spent`."
            ],
            "type": "u64"
          },
          {
            "name": "spent",
            "type": "u64"
          },
          {
            "name": "guesses",
            "type": "u32"
          },
          {
            "name": "lastGuessSlot",
            "type": "u64"
          },
          {
            "name": "historyHead",
            "type": "u8"
          },
          {
            "name": "history",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "guessRecord"
                  }
                },
                16
              ]
            }
          }
        ]
      }
    },
    {
      "name": "secret",
      "docs": [
        "The secret code. Delegated to the TEE with a private permission and **no members**, so no",
        "wallet, session key, or the creator can read it. Only the program (running inside the TEE) does."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "ready",
            "type": "bool"
          },
          {
            "name": "code",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          }
        ]
      }
    },
    {
      "name": "vault",
      "docs": [
        "The public face of a heist: pot, clock, and how close anyone has got. Never the secret."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "vaultId",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "codeLen",
            "type": "u8"
          },
          {
            "name": "symbols",
            "type": "u8"
          },
          {
            "name": "seedLamports",
            "docs": [
              "Creator's stake, held in this account from creation."
            ],
            "type": "u64"
          },
          {
            "name": "guessFee",
            "docs": [
              "Price of a seat's first guess; each later guess costs `fee_step` more than the one before."
            ],
            "type": "u64"
          },
          {
            "name": "feeStep",
            "type": "u64"
          },
          {
            "name": "creatorBps",
            "type": "u16"
          },
          {
            "name": "consolationBps",
            "type": "u16"
          },
          {
            "name": "durationSecs",
            "type": "u32"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "docs": [
              "While Active: when guessing closes (set by `start_game`). While in the Lobby: the deadline",
              "after which anyone may call the game off."
            ],
            "type": "i64"
          },
          {
            "name": "vrfRequested",
            "type": "bool"
          },
          {
            "name": "vrfRequestedAt",
            "type": "i64"
          },
          {
            "name": "expiryScheduled",
            "type": "bool"
          },
          {
            "name": "fees",
            "docs": [
              "Sum of every fee paid. Lives in the seats until settlement; the pot is `seed + fees`."
            ],
            "type": "u64"
          },
          {
            "name": "guesses",
            "type": "u32"
          },
          {
            "name": "bestBlack",
            "docs": [
              "Highest black-peg count anyone has reached, and who got there first."
            ],
            "type": "u8"
          },
          {
            "name": "bestBy",
            "type": "pubkey"
          },
          {
            "name": "winner",
            "type": "pubkey"
          },
          {
            "name": "revealed",
            "docs": [
              "The code, copied here only once the vault is final."
            ],
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "seatCount",
            "type": "u8"
          },
          {
            "name": "seats",
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "settled",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "vaultParams",
      "docs": [
        "Everything a creator chooses. The secret itself is not a parameter: the VRF picks it."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "codeLen",
            "type": "u8"
          },
          {
            "name": "symbols",
            "type": "u8"
          },
          {
            "name": "seedLamports",
            "type": "u64"
          },
          {
            "name": "guessFee",
            "type": "u64"
          },
          {
            "name": "feeStep",
            "type": "u64"
          },
          {
            "name": "creatorBps",
            "type": "u16"
          },
          {
            "name": "consolationBps",
            "type": "u16"
          },
          {
            "name": "durationSecs",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "vaultSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "winner",
            "type": "pubkey"
          },
          {
            "name": "closest",
            "type": "pubkey"
          },
          {
            "name": "fees",
            "type": "u64"
          },
          {
            "name": "toWinner",
            "type": "u64"
          },
          {
            "name": "toCreator",
            "type": "u64"
          },
          {
            "name": "toClosest",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
