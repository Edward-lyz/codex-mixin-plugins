// Offline fallback model tables of magpie-providers-hub 0.13.28 (MIT, DSH Providers Hub contributors).
// Generated from the upstream channel modules' static `fallbackModels` tables; no login, network or
// local-store code from the upstream package is shipped here.
export const CHANNELS = [
  {
    "id": "qiniu",
    "displayName": "七牛云",
    "models": {
      "conatus-free": {
        "name": "Conatus Free",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        },
        "free": true
      },
      "kimi-k3-free": {
        "name": "Moonshot Kimi K3 Free",
        "limit": {
          "context": 1048576,
          "output": 1048576
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        },
        "free": true
      },
      "nemotron-3-ultra-550b-a55b0-free": {
        "name": "NVIDIA Nemotron 3 Ultra 550b A55b0 Free",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        },
        "free": true
      },
      "glm-4.5-air-free": {
        "name": "Z.ai GLM 4.5 Air Free",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        },
        "free": true
      },
      "deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4-flash": {
        "name": "DeepSeek V4 Flash",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "kimi-k3": {
        "name": "Moonshot Kimi K3",
        "limit": {
          "context": 1048576,
          "output": 1048576
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "minimax-m3": {
        "name": "MiniMax M3",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3.7-max": {
        "name": "Qwen3.7 Max",
        "limit": {
          "context": 1000000,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3.8-max": {
        "name": "Qwen3.8 Max",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "glm-5.3-flash": {
        "name": "Z.ai GLM 5.3 Flash",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "MiniMax-M1": {
        "name": "MiniMax M1",
        "limit": {
          "context": 1000000,
          "output": 80000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "doubao-seed-2-1-lite": {
        "name": "ByteDance Doubao Seed 2.1 Lite",
        "limit": {
          "context": 1024000,
          "output": 256000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-2-1-pro": {
        "name": "ByteDance Doubao Seed 2.1 Pro",
        "limit": {
          "context": 256000,
          "output": 256000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-2-1-turbo": {
        "name": "ByteDance Doubao Seed 2.1 Turbo",
        "limit": {
          "context": 256000,
          "output": 256000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "deepseek-r1": {
        "name": "DeepSeek R1",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-r1-0528": {
        "name": "DeepSeek R1 0528",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3": {
        "name": "DeepSeek V3",
        "limit": {
          "context": 128000,
          "output": 16000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3.1": {
        "name": "DeepSeek V3.1",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3.1-terminus": {
        "name": "DeepSeek V3.1 Terminus",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3.1-terminus-thinking": {
        "name": "DeepSeek V3.1 Terminus Thinking",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3.2-251201": {
        "name": "DeepSeek V3.2 251201",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3.2-exp": {
        "name": "DeepSeek V3.2 Exp",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v3.2-exp-thinking": {
        "name": "DeepSeek V3.2 Exp Thinking",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4-flash-202605": {
        "name": "DeepSeek V4 Flash 202605",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4-flash-20260731": {
        "name": "DeepSeek V4 Flash 20260731",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4-flash-vision-exp": {
        "name": "DeepSeek V4 Flash Vision Exp",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "deepseek-v4-pro-0813": {
        "name": "DeepSeek V4 Pro 0813",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4-pro-202606": {
        "name": "DeepSeek V4 Pro 202606",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4.1-flash": {
        "name": "DeepSeek V4.1 Flash",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "deepseek-v4.1-flash-1017": {
        "name": "DeepSeek V4.1 Flash 1017",
        "limit": {
          "context": 1000000,
          "output": 384000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "doubao-1.5-pro-32k": {
        "name": "Doubao 1.5 Pro 32k",
        "limit": {
          "context": 128000,
          "output": 12000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "doubao-1.5-thinking-pro": {
        "name": "Doubao 1.5 Thinking Pro",
        "limit": {
          "context": 128000,
          "output": 16000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "doubao-1.5-vision-pro": {
        "name": "Doubao 1.5 Vision Pro",
        "limit": {
          "context": 128000,
          "output": 16000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-1.6": {
        "name": "Doubao Seed 1.6",
        "limit": {
          "context": 256000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-1.6-flash": {
        "name": "Doubao Seed 1.6 Flash",
        "limit": {
          "context": 256000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-1.6-thinking": {
        "name": "Doubao Seed 1.6 Thinking",
        "limit": {
          "context": 256000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-2.0-code": {
        "name": "Doubao Seed 2.0 Code",
        "limit": {
          "context": 256000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-2.0-lite": {
        "name": "Doubao Seed 2.0 Lite",
        "limit": {
          "context": 256000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-2.0-mini": {
        "name": "Doubao Seed 2.0 Mini",
        "limit": {
          "context": 256000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "doubao-seed-2.0-pro": {
        "name": "Doubao Seed 2.0 Pro",
        "limit": {
          "context": 256000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "glm-4.5": {
        "name": "GLM 4.5",
        "limit": {
          "context": 131072,
          "output": 98304
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "kimi-k2": {
        "name": "Kimi K2",
        "limit": {
          "context": 128000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "longcat-flash-lite": {
        "name": "Meituan LongCat Flash Lite",
        "limit": {
          "context": 256000,
          "output": 256000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "minimax-m2": {
        "name": "MiniMax M2",
        "limit": {
          "context": 200000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "minimax-m2.1": {
        "name": "MiniMax M2.1",
        "limit": {
          "context": 204800,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "minimax-m2.5": {
        "name": "MiniMax M2.5",
        "limit": {
          "context": 204800,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "minimax-m2.5-highspeed": {
        "name": "MiniMax M2.5 Highspeed",
        "limit": {
          "context": 204800,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "minimax-m2.7": {
        "name": "MiniMax M2.7",
        "limit": {
          "context": 204800,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "minimax-m3.1-flash": {
        "name": "MiniMax M3.1 Flash",
        "limit": {
          "context": 1000000,
          "output": 512000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "kimi-k2-thinking": {
        "name": "Moonshot Kimi K2 Thinking",
        "limit": {
          "context": 256000,
          "output": 100000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "kimi-k2.5": {
        "name": "Moonshot Kimi K2.5",
        "limit": {
          "context": 256000,
          "output": 256000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "kimi-k2.6": {
        "name": "Moonshot Kimi K2.6",
        "limit": {
          "context": 262000,
          "output": 262000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "kimi-k2.7-code": {
        "name": "Moonshot Kimi K2.7 Code",
        "limit": {
          "context": 262144,
          "output": 262144
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "kimi-k3.1-pro": {
        "name": "Moonshot Kimi K3.1 Pro",
        "limit": {
          "context": 1048576,
          "output": 1048576
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "kimi-k3.1-pro-highspeed": {
        "name": "Moonshot Kimi K3.1 Pro Highspeed",
        "limit": {
          "context": 1048576,
          "output": 1048576
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen-max-2025-01-25": {
        "name": "Qwen Max 2025 01 25",
        "limit": {
          "context": 128000,
          "output": 4096
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen-turbo": {
        "name": "Qwen Turbo",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen-vl-max-2025-01-25": {
        "name": "Qwen VL Max 2025 01 25",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3.5-plus": {
        "name": "Qwen3.5 Plus",
        "limit": {
          "context": 1000000,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3.6-27b": {
        "name": "Qwen3.6 27b",
        "limit": {
          "context": 262100,
          "output": 262100
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3.6-plus": {
        "name": "Qwen3.6 Plus",
        "limit": {
          "context": 1000000,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3.7-flash": {
        "name": "Qwen3.7 Flash",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3.7-plus": {
        "name": "Qwen3.7 Plus",
        "limit": {
          "context": 1000000,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3.8-flash-next": {
        "name": "Qwen3.8 Flash Next",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen2.5-vl-72b-instruct": {
        "name": "Qwen2.5 VL 72b Instruct",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3-235b-a22b": {
        "name": "Qwen3 235b A22b",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-235b-a22b-instruct-2507": {
        "name": "Qwen3 235b A22b Instruct 2507",
        "limit": {
          "context": 262144,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-235b-a22b-thinking-2507": {
        "name": "Qwen3 235b A22b Thinking 2507",
        "limit": {
          "context": 262144,
          "output": 4096
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-30b-a3b": {
        "name": "Qwen3 30b A3b",
        "limit": {
          "context": 40000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-30b-a3b-instruct-2507": {
        "name": "Qwen3 30b A3b Instruct 2507",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-30b-a3b-thinking-2507": {
        "name": "Qwen3 30b A3b Thinking 2507",
        "limit": {
          "context": 126000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-32b": {
        "name": "Qwen3 32b",
        "limit": {
          "context": 40000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-coder-480b-a35b-instruct": {
        "name": "Qwen3 Coder 480b A35b Instruct",
        "limit": {
          "context": 262000,
          "output": 4096
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-max": {
        "name": "Qwen3 Max",
        "limit": {
          "context": 262144,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-max-preview": {
        "name": "Qwen3 Max Preview",
        "limit": {
          "context": 256000,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-next-80b-a3b-instruct": {
        "name": "Qwen3 Next 80b A3b Instruct",
        "limit": {
          "context": 131072,
          "output": 32768
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-next-80b-a3b-thinking": {
        "name": "Qwen3 Next 80b A3b Thinking",
        "limit": {
          "context": 131072,
          "output": 32768
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "qwen3-vl-30b-a3b-thinking": {
        "name": "Qwen3 VL 30b A3b Thinking",
        "limit": {
          "context": 128000,
          "output": 32000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "qwen3.5-397b-a17b": {
        "name": "Qwen3.5 397b A17b",
        "limit": {
          "context": 256000,
          "output": 64000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "step-3.7-flash": {
        "name": "StepFun Step 3.7 Flash",
        "limit": {
          "context": 256000,
          "output": 256000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "hy3-preview": {
        "name": "Tencent HY3 Preview",
        "limit": {
          "context": 262144,
          "output": 262144
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "hy4-preview": {
        "name": "Tencent HY4 Preview",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "mimo-v2.6-flash": {
        "name": "Xiaomi MiMo V2.6 Flash",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "mimo-v2.6-pro": {
        "name": "Xiaomi MiMo V2.6 Pro",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        }
      },
      "glm-4.6": {
        "name": "Z.ai GLM 4.6",
        "limit": {
          "context": 200000,
          "output": 200000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "glm-4.7": {
        "name": "Z.ai GLM 4.7",
        "limit": {
          "context": 200000,
          "output": 200000
        },
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "glm-5": {
        "name": "Z.ai GLM 5",
        "limit": {
          "context": 200000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "glm-5.1": {
        "name": "Z.ai GLM 5.1",
        "limit": {
          "context": 200000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "glm-5.2": {
        "name": "Z.ai GLM 5.2",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      },
      "glm-5.3": {
        "name": "Z.ai GLM 5.3",
        "limit": {
          "context": 1000000,
          "output": 128000
        },
        "tool_call": true,
        "reasoning": true,
        "modalities": {
          "input": [
            "text"
          ]
        }
      }
    }
  },
  {
    "id": "astudio",
    "displayName": "AStudio（讯飞）",
    "models": {
      "xopdsv4flash0731in": {
        "name": "DeepSeek V4 Flash",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true
      },
      "spark-x": {
        "name": "讯飞星火 X",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true
      }
    }
  },
  {
    "id": "accio",
    "displayName": "Accio (阿里)",
    "models": {
      "qwen-3-8-27b": {
        "name": "Qwen 3.8 27B · x0.013",
        "limit": {
          "context": 512000,
          "output": 8192
        },
        "tool_call": true
      },
      "qwen-3-8-flash": {
        "name": "Qwen 3.8 Flash · x0.03",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "glm-5-3-flash": {
        "name": "GLM 5.3 Flash · x0.03",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "deepseek-v4-1-flash": {
        "name": "DeepSeek V4.1 Flash · x0.045",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "minimax-m3": {
        "name": "MiniMax M3 · x0.08",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "glm-5-1": {
        "name": "GLM 5.1 · x0.12",
        "limit": {
          "context": 200000,
          "output": 8192
        },
        "tool_call": true
      },
      "standard": {
        "name": "Standard · x0.13",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "qwen-3-5-a3b": {
        "name": "Qwen 3.5 A3B · x0.13",
        "limit": {
          "context": 256000,
          "output": 8192
        },
        "tool_call": true
      },
      "kimi-k2-6": {
        "name": "Kimi K2.6 · x0.14",
        "limit": {
          "context": 256000,
          "output": 8192
        },
        "tool_call": true
      },
      "glm-5-3": {
        "name": "GLM-5.3 · x0.16",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "glm-5-2": {
        "name": "GLM 5.2 · x0.16",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro · x0.17",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "qwen-3-8-max": {
        "name": "Qwen 3.8 Max · x0.44",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "professional": {
        "name": "Professional · x1",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      },
      "ultimate": {
        "name": "Ultimate · x2.8",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true
      }
    }
  },
  {
    "id": "loomy",
    "displayName": "Loomy (讯飞)",
    "models": {
      "deepseek-v4-flash-0731": {
        "name": "DeepSeek V4 Flash 0731 · x3.0",
        "limit": {
          "context": 1048576,
          "output": 8192
        }
      },
      "MiniMax-M3": {
        "name": "MiniMax M3 · x4.0",
        "limit": {
          "context": 1048576,
          "output": 8192
        }
      },
      "Kimi-k2.6": {
        "name": "Kimi k2.6 · x6.5",
        "limit": {
          "context": 262144,
          "output": 8192
        }
      },
      "qwen-3.8-max": {
        "name": "Qwen 3.8 Max · x12.0",
        "limit": {
          "context": 1000000,
          "output": 8192
        }
      },
      "GLM-5.3-Flash": {
        "name": "GLM 5.3 Flash · x0.8",
        "limit": {
          "context": 1048576,
          "output": 8192
        }
      },
      "qwen3.8-flash": {
        "name": "qwen 3.8 flash · x0.8",
        "limit": {
          "context": 1000000,
          "output": 8192
        }
      },
      "spark-x": {
        "name": "Spark X2.5 · x0.1",
        "limit": {
          "context": 262144,
          "output": 8192
        }
      },
      "mimo-v2.5": {
        "name": "MiMo V2.5 · x3.3",
        "limit": {
          "context": 1048576,
          "output": 8192
        }
      }
    }
  },
  {
    "id": "marvis",
    "displayName": "腾讯 Marvis",
    "models": {
      "DeepSeek V4.1 Flash": {
        "name": "DeepSeek V4.1 Flash",
        "attachment": true,
        "tool_call": true,
        "reasoning": false,
        "modalities": {
          "input": [
            "text",
            "image"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": false,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true
          }
        },
        "limit": {
          "context": 1000000,
          "output": 32000
        }
      }
    }
  },
  {
    "id": "lobsterai",
    "displayName": "LobsterAI（有道龙虾）",
    "models": {
      "deepseek-flash": {
        "name": "DeepSeek-V4.1-Flash",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "deepseek-v4-pro": {
        "name": "DeepSeek-V4-Pro",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "deepseek-v4-flash": {
        "name": "DeepSeek-V4-Flash",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "deepseek-v4-flash-vision-exp": {
        "name": "DeepSeek-V4-Flash-Vision-Exp",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "glm-5.3": {
        "name": "GLM-5.3",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "glm-5.3-flash": {
        "name": "GLM-5.3-Flash",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "glm-5.3-flashx": {
        "name": "GLM-5.3-FlashX",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "glm-5.2": {
        "name": "GLM-5.2",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "kimi-k3.1-pro": {
        "name": "Kimi-K3.1-Pro",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "kimi-k3.1-pro-highspeed": {
        "name": "Kimi-K3.1-Pro-Highspeed",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "kimi-k2.8-preview": {
        "name": "Kimi-K2.8-Preview",
        "limit": {
          "context": 262144,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "MiniMax-M3": {
        "name": "MiniMax-M3",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "MiniMax-M3.1-Flash": {
        "name": "MiniMax-M3.1-Flash",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "qwen3.8-max": {
        "name": "Qwen3.8-Max",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "qwen3.8-flash": {
        "name": "Qwen3.8-Flash",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "qwen3.8-omni-flash": {
        "name": "Qwen3.8-Omni-Flash",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "qwen3.7-max": {
        "name": "Qwen3.7-Max",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "qwen3.7-plus": {
        "name": "Qwen3.7-Plus",
        "limit": {
          "context": 1000000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      },
      "doubao-seed-2-1-pro-260915": {
        "name": "Doubao-Seed-2.1-Pro",
        "limit": {
          "context": 256000,
          "output": 8192
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": true,
        "modalities": {
          "input": [
            "text",
            "image"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true,
          "input": {
            "text": true,
            "image": true,
            "audio": false,
            "video": false,
            "pdf": false
          },
          "output": {
            "text": true,
            "image": false,
            "audio": false,
            "video": false,
            "pdf": false
          }
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      }
    }
  },
  {
    "id": "monkeycode",
    "displayName": "MonkeyCode",
    "models": {
      "monkeycode-basic/deepseek-flash": {
        "name": "DeepSeek Flash（basic 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-basic/deepseek-v4-flash": {
        "name": "DeepSeek V4 Flash（basic 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-pro/deepseek-flash": {
        "name": "DeepSeek Flash（pro 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-pro/deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro（pro 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-ultra/deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro（ultra 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "deepseek-flash": {
        "name": "DeepSeek Flash（按积分计费）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "deepseek-v4-flash": {
        "name": "DeepSeek V4 Flash（按积分计费）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro（按积分计费）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "glm-5": {
        "name": "GLM-5（按积分计费）",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      }
    }
  },
  {
    "id": "monkeycode-intl",
    "displayName": "MonkeyCode (国际版)",
    "models": {
      "monkeycode-basic/deepseek-flash": {
        "name": "DeepSeek Flash（basic 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-basic/deepseek-v4-flash": {
        "name": "DeepSeek V4 Flash（basic 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-pro/deepseek-flash": {
        "name": "DeepSeek Flash（pro 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-pro/deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro（pro 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "monkeycode-ultra/deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro（ultra 额度）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "deepseek-flash": {
        "name": "DeepSeek Flash（按积分计费）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "deepseek-v4-flash": {
        "name": "DeepSeek V4 Flash（按积分计费）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "deepseek-v4-pro": {
        "name": "DeepSeek V4 Pro（按积分计费）",
        "limit": {
          "context": 1048576,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "toolcall": true
        },
        "options": {
          "reasoning_efforts": [
            "none",
            "low",
            "medium",
            "high"
          ],
          "default_reasoning_effort": "medium"
        },
        "headers": {},
        "variants": {
          "none": {
            "reasoning_effort": "none"
          },
          "low": {
            "reasoning_effort": "low"
          },
          "medium": {
            "reasoning_effort": "medium"
          },
          "high": {
            "reasoning_effort": "high"
          }
        },
        "status": "active",
        "release_date": "",
        "defaultEffort": "medium"
      },
      "glm-5": {
        "name": "GLM-5（按积分计费）",
        "limit": {
          "context": 128000,
          "output": 8192
        },
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "variants": {},
        "status": "active",
        "release_date": ""
      }
    }
  },
  {
    "id": "coze",
    "displayName": "扣子 Coze",
    "models": {
      "glm-5.3-flash": {
        "name": "GLM-5.3-Flash",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "glm5.1": {
        "name": "GLM-5.1",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "kimi-k2.7-code": {
        "name": "Kimi-K2.7 Code",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "deepseek-v4.1-flash-1017": {
        "name": "DeepSeek-V4.1-Flash",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "deepseek-v4-pro-0813": {
        "name": "DeepSeek-v4-Pro",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "deepseek-v4-flash-0731": {
        "name": "DeepSeek-v4-Flash",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "seed-2.1-pro": {
        "name": "Doubao-Seed-2.1-pro",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "seed-2.1-turbo-paid": {
        "name": "Doubao-Seed-2.1-turbo",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "ali_qwen3.7_plus": {
        "name": "Qwen-3.7-Plus",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "openai_qwen3.7-max": {
        "name": "Qwen-3.7-Max",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "minimax-m3": {
        "name": "Minimax-M3",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "doubao-seed-2-0-pro-260215": {
        "name": "Doubao-Seed-2.0-pro",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "doubao-seed-2-0-lite-260215": {
        "name": "Doubao-Seed-2.0-lite",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "doubao-seed-2-0-mini-260215": {
        "name": "Doubao-Seed-2.0-mini",
        "limit": {},
        "tool_call": true,
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": true,
          "toolcall": true
        },
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      }
    }
  },
  {
    "id": "magicrew",
    "displayName": "超级麦吉 (MagiCrew 国内)",
    "models": {}
  },
  {
    "id": "magicrew-intl",
    "displayName": "MagiCrew (国际版)",
    "models": {}
  },
  {
    "id": "autoclaw",
    "displayName": "AutoClaw（国际版）",
    "models": {
      "zai_glm-5.3-flash": {
        "name": "GLM-5.3-Flash (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        },
        "free": true
      },
      "zaicoding_glm-5.3": {
        "name": "GLM-5.3 (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_auto": {
        "name": "Auto (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_auto-fast": {
        "name": "Auto-Fast (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_glm-x-preview": {
        "name": "zai_glm-x-preview (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_glm-5.3-flashx-legal": {
        "name": "zai_glm-5.3-flashx-legal (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      }
    }
  },
  {
    "id": "autoclaw-cn",
    "displayName": "AutoClaw（国内版）",
    "models": {
      "zai_glm-5.3-flash": {
        "name": "GLM-5.3-Flash (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        },
        "free": true
      },
      "zaicoding_glm-5.3": {
        "name": "GLM-5.3 (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_auto": {
        "name": "Auto (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_auto-fast": {
        "name": "Auto-Fast (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_glm-x-preview": {
        "name": "zai_glm-x-preview (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      },
      "zai_glm-5.3-flashx-legal": {
        "name": "zai_glm-5.3-flashx-legal (AutoClaw)",
        "limit": {
          "context": 1048576,
          "output": 65536
        },
        "tool_call": true,
        "reasoning": true,
        "attachment": false,
        "modalities": {
          "input": [
            "text"
          ],
          "output": [
            "text"
          ]
        },
        "capabilities": {
          "temperature": true,
          "reasoning": true,
          "attachment": false,
          "toolcall": true,
          "input": {
            "text": true,
            "image": false
          },
          "output": {
            "text": true
          }
        },
        "options": {
          "reasoning_efforts": [
            "low",
            "high",
            "max"
          ],
          "default_reasoning_effort": "high"
        }
      }
    }
  },
  {
    "id": "qwenwork-intl",
    "displayName": "千问办公 (国际版)",
    "models": {
      "qwork-auto": {
        "name": "Standard｜Qwen3.8-Flash",
        "limit": {
          "context": 180000,
          "output": 0
        },
        "tool_call": true,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "qwork-advanced": {
        "name": "Pro",
        "limit": {
          "context": 180000,
          "output": 0
        },
        "tool_call": true,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "qwork-ultimate": {
        "name": "Flagship",
        "limit": {
          "context": 180000,
          "output": 0
        },
        "tool_call": true,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      }
    }
  },
  {
    "id": "today",
    "displayName": "Today (国内版)",
    "models": {
      "deepseek-v4.1-flash": {
        "name": "DeepSeek V4.1 Flash",
        "limit": {
          "context": 131072,
          "output": 8192
        },
        "tool_call": false,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "glm-5.3": {
        "name": "GLM 5.3",
        "limit": {
          "context": 131072,
          "output": 8192
        },
        "tool_call": false,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "minimax-m31-flash": {
        "name": "MiniMax M3.1 Flash",
        "limit": {
          "context": 131072,
          "output": 8192
        },
        "tool_call": false,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      }
    }
  },
  {
    "id": "today-intl",
    "displayName": "Today (国际版)",
    "models": {
      "deepseek-v4.1-flash": {
        "name": "DeepSeek V4.1 Flash",
        "limit": {
          "context": 131072,
          "output": 8192
        },
        "tool_call": false,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "glm-5.3": {
        "name": "GLM 5.3",
        "limit": {
          "context": 131072,
          "output": 8192
        },
        "tool_call": false,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      },
      "minimax-m31-flash": {
        "name": "MiniMax M3.1 Flash",
        "limit": {
          "context": 131072,
          "output": 8192
        },
        "tool_call": false,
        "options": {},
        "headers": {},
        "status": "active",
        "release_date": ""
      }
    }
  }
]
