"""Try a local adapter on a work excerpt without switching the Turnwise model."""
import argparse
import json
import sys
from pathlib import Path
from finetune import MODEL, MAX_LENGTH
from engine import parse, prompt, RULES, ROLES, score

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, help="Omit for the original MLX model")
    parser.add_argument("--role",choices=ROLES,default="Support")
    args=parser.parse_args()
    if sys.stdin.isatty():
        print("Enter a synthetic work example with speaker labels. Finish with Ctrl-D on a new line.")
    turns=parse(args.role,sys.stdin.read())
    rules={k:v for k,v in RULES.items() if len(v)==4 or v[4]==args.role}
    adapter=args.run.resolve()/"adapter" if args.run else None
    if adapter and not (adapter/"adapters.safetensors").exists():
        raise SystemExit("Expected a run folder containing adapter/adapters.safetensors.")
    from mlx_lm import load,generate
    model,tok=load(str(MODEL),adapter_path=str(adapter) if adapter else None)
    request=prompt(args.role,turns,rules)
    # Ollama supplies this schema out of band. Plain MLX generation needs it in the prompt.
    request["messages"][0]["content"] += """
Output ONLY JSON in this exact format, with no commentary or markdown.
{"scope":"work","events":[{"turn":"2","rule":"clarity","reason":"The employee illustrates the fee with an example.","suggestion":"Check whether the customer understands the bill."}]}
Use the appropriate rule key from criteria, with a short reason and suggestion.
For neutral work return {"scope":"work","events":[]}. For private or uncertain content use scope private or uncertain and no events."""
    prefix='{"scope":'
    formatted=tok.apply_chat_template(request["messages"],tokenize=False,
                                      add_generation_prompt=True,enable_thinking=False)
    tokens=tok.encode(formatted+prefix,add_special_tokens=False)
    if len(tokens)>MAX_LENGTH:
        raise SystemExit("Please use a shorter conversation.")
    raw=prefix+generate(model,tok,prompt=tokens,max_tokens=600,verbose=False)
    try:
        output=json.loads(raw)
        if output["scope"]!="work":
            print("Scoring paused.")
            return
        report=score(output,turns,rules)
        report["model"]="Qwen3-8B MLX · "+(args.run.name if adapter else "base")
        print(json.dumps(report,ensure_ascii=False,indent=2))
    except (ValueError,KeyError,TypeError,AttributeError):
        raise SystemExit("The model did not give a usable evaluation. Keep this adapter offline.")

if __name__=="__main__":
    main()
