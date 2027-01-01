---
title: "An Introduction to How AI Learns"
date: 2026-12-07
---

I can run 1 mile in 10 minutes, 3 miles in 33 minutes, and 4 miles in 50 minutes.

How fast do you predict I’ll run 2 miles?

I bet you predicted around 20-25 minutes. I assume the answer came to you almost intuitively.

***An AI system does not have that intuition. Instead, we must build it.***

## The Foggy Hill

Picture you are stuck on a hill in a thick fog. You can’t see anything, not even the fingers in front of your face. You have no recollection of how you got there. All that you remember is that you need to get to the bottom.

What would you do?

You could pick a direction and hope for the best. But you could easily find yourself climbing uphill.

If you haven’t figured out a better approach, pause and consider what information you can learn by using your feet.

If I were in this situation, I would nudge my feet out around me to feel the slope of the ground. I’d search for the direction with the steepest slope downward (ignoring that I can’t survive a cliff-drop). Then, I’d set out in that direction.

I wouldn’t follow it blindly either. I know hills can wind and turn, becoming valleys or plateaus. As I walk, I’d continue to feel the ground around me to make sure I am still on the best path.

If I reached a point where the ground completely flattens out for a period and all around me is either flat or uphill, I’d assume I’ve reached the bottom.

Now, what does that have to do with AI?

## What is the Hill?

Every location on the hill is a guess at the prediction rule. The position left-to-right is my average pace, and forward-to-backwards is my default buffer for a slower warmup pace. The height is how far off the prediction rule is when compared against my past runs.

![A dot labelled "you" with four arrows: right is slower pace (more min/mile), left is faster pace, up is more warm-up, down is less warm-up.](/writing/how-ai-learns-directions.svg)

Let’s try an example starting at average pace = 1 minute per mile and warmup buffer = 1 minute. This rule predicts that I would run 2 miles in 3 minutes. Woah! I’d be blazing fast! Unfortunately, when we compare the predictor against my past runs:

| Miles | Predicted | Actual | Off by |
| ----- | --------- | ------ | ------ |
| 1 | 2 | 10 | 8 |
| 3 | 4 | 33 | 29 |
| 4 | 5 | 50 | 45 |
| **Total** | | | **82** |

We find that it has a massive error of 82 minutes across only 3 runs. This is a bad predictor.

But now where do we go?

## Nudging the Ground

Let’s keep the 1-minute warmup, but adjust the average pace slightly from 1 to 1.2 minutes per mile. This is us nudging our foot out to the right. But we still have to measure the height our foot is feeling. We recalculate the error using the new values and find that it has reduced by 1.6 minutes to 80.4 minutes total. Now we know slowing our pace reduces our error, taking us further downhill towards our goal.

Now, repeat the process for the warmup time, nudging our foot out the same distance but this time directly in front. We adjust to a 1.2-minute warmup and keep the pace at 1 min/mi. We find that this also reduced the error by 0.6 minutes to 81.4 minutes.

So which way do you step? To the right (slowing the average pace)? Forward (increasing the warmup)?

## Choosing a Direction

Why diagonally, of course! We aren’t stuck in a Game Boy-era Pokémon game. Why choose one when you can choose both?

Although, diagonal is a bit of a cop-out answer. There are infinitely many diagonal options between going directly right and going straight ahead. So the better question is which diagonal do you choose?

Since slowing the average pace reduced the error by more (1.6 vs 0.6), our diagonal should move us more in this direction. We can achieve this by moving in proportion to the impact each had on the error. In other words, for every 2.2 steps we take, 1.6 should go to the right to slow the pace, and the other 0.6 should go forward increasing the warmup time.

Great! Let’s head that direction to reduce our error and walk our way down the hill.

## One Foot in Front of the Other

After we take a step, we have to repeat the whole process again to make sure we are still heading in the best direction. This involves nudging our feet out and checking the impact on the error, then settling on a direction and taking another step. This gets repeated until the AI finds no direction that takes us further downhill.

In practice, that looks something like the following:

| Step | Pace | Warm-up | Error |
| ---- | ---- | ------- | ----- |
| Start | 1.00 | 1.00 | 82.0 |
| 1 | 1.73 | 1.27 | 75.4 |
| 2 | 2.45 | 1.55 | 68.7 |
| 3 | 3.18 | 1.82 | 62.1 |
| … | | | |
| Bottom | ~13.0 | ~−3.0 | ~4.0 |

The AI’s best prediction rule at the bottom of the hill uses a 13 min/mi average pace and a -3 minute warmup.

Wait a second…

How can a warmup be negative?

In reality, it can't. But the AI is doing the best it can with the tools we gave it.

The issue is my pace isn’t the same across all runs. It slows down the further I run. We can see this in my previous runs. I go from 10 min/mi at 1 mile up to 12.5 min/mi at 4 miles. But we didn’t give AI the tools to model a scenario like that.

The AI has to compensate for the slower pace in my 4-mile example run. It does this by slowing the average pace, but speeding me up for the shorter runs by subtracting 3 minutes for the warmup.

And while it doesn’t model the reality of the situation, it is actually a pretty good predictor. For my 2-mile run, it predicts I’d run 23 minutes.

Would you look at that! That’s right in line with our 20--25-minute guess. We’ve systematically built intuition into the AI model!

## The End

Congratulations, you’ve just discovered ***Gradient Descent***! The AI learns by feeling which direction reduces the error, taking a step, and repeating. This is a fundamental approach for building AI systems.

And guess what. I hid a bunch of heavy-duty math concepts in there without ever showing you a single equation. But it's all there (*sneaky-sneaky*). Nudging our feet out to feel the slope of the hill was approximating partial derivatives. Choosing our direction was linear algebra and uncovered the ***gradient*** - a special vector from which this algorithm gets its name.

See - math isn’t so scary. It’s just those pesky unknown symbols that overload our brains.

This was a simplified example. There are some concepts we didn’t touch on that are critical to its functionality. For example, we never determined how far to go before nudging around us again. This is known as step size or ***learning rate***. Choosing the wrong learning rate can break the whole system. But that’s for another day.

Our system couldn’t quite match reality because we only had two knobs to move around and navigate the hill with (pace and warmup). We can add a lot more - dozens or hundreds or even billions. The same principles apply. It just takes our hill from 3D into many-D.

This added complexity is part of how we get to the AI you picture when I say AI. ChatGPT, Claude, and all the others use a much more sophisticated version of this approach to build their models. Instead of predicting a running time, they’re predicting the next bit of text to include in a response. And they trained on piles of written works to learn a rule of thumb to make that prediction. It boils down to the same steps as our simple example.

Hopefully, this little 2-mile predictor helped clear the fog surrounding AI.

---

How ai was used for this post:

- feedback/review
- no writing, no words added, this is my voice and my writing for better or worse
- im currently using ai to refresh my ai understanding so some of the tools used in this were guided by lessons from claude
- claude filled in some of the calculations, since they are relatively simple and after writing 3 drafts and changing the numbers around i got tired of recalculating
- generate the diagram
- i copied the accent mark for pokemon from claude lol
