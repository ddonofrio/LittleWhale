# The predefined training got an id of its own

The predefined training "3D SPA creation" had been given the id the Matter Lister agent already had. A training and an agent are different kinds of item and nothing read one for the other, but the libraries' rule is that no two predefined items share an id. The training's id was changed to one nothing else uses, in its `training.json` and in the two tests that find it by id.

- [`trainings/littlewhale/3d-spa-creation/training.json`](../../trainings/littlewhale/3d-spa-creation/training.json)
