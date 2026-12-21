import math

def dcf(fcf, shares, growth, discount, terminal, net_cash=0):
    if fcf <= 0 or shares <= 0 or discount <= terminal or growth <= -1: return None
    flows=[fcf*(1+growth)**i for i in range(1,6)]
    pv=sum(v/(1+discount)**i for i,v in enumerate(flows,1))
    tv=flows[-1]*(1+terminal)/(discount-terminal)/(1+discount)**5
    return max(0,(pv+tv+net_cash)/shares)
