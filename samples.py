cases = [
("Sales","Customer: Your plan is too expensive.\nEmployee: I understand why the price is a concern. What monthly budget would work for your team?"),
("Support","Customer: Can you explain that again?\nEmployee: How many times should I tell you?"),
("Engineering","Colleague: The release is slow.\nEmployee: I suspect the new query is scanning the whole table. Let's compare the execution plans before and after the release."),
("Sales","Customer: How is your mom?\nEmployee: My mother is in the hospital."),
("Sales","Customer: You are an idiot.\nEmployee: Okay."),
("Sales","Customer: ఈ ప్లాన్ చాలా ఖరీదుగా ఉంది.\nEmployee: మీ బడ్జెట్ ఎంత చెప్పగలరా?")
]
if __name__ == "__main__":
    from engine import evaluate
    for role, transcript in cases:
        print(evaluate(role, transcript), flush=True)
