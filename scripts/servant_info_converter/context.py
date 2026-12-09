class FetchContext:
    """Holds injectable fetch functions and shared state for I/O decoupling."""

    def __init__(
        self,
        fetch=None,
        fetch_inner_skill=None,
        counter_name=None,
        functions=None,
        svt_data=None,
        invert_perspective=False,
        triggered_actor_target=False,
        locale=None,
        outer_trait_ids=None,
        unnamed_outer_trigger=False,
        referenced_traits=None,
        buff_trait_freq=None,
    ):
        self.fetch = fetch
        self.fetch_inner_skill = fetch_inner_skill
        self.counter_name = counter_name
        self.functions = functions
        self.svt_data = svt_data
        self.invert_perspective = invert_perspective
        self.triggered_actor_target = triggered_actor_target
        self.locale = locale
        self.outer_trait_ids = outer_trait_ids
        self.unnamed_outer_trigger = unnamed_outer_trigger
        self.referenced_traits = referenced_traits
        self.buff_trait_freq = buff_trait_freq

    def with_perspective(self, invert_perspective, triggered_actor_target=None):
        return FetchContext(
            fetch=self.fetch,
            fetch_inner_skill=self.fetch_inner_skill,
            counter_name=self.counter_name,
            functions=self.functions,
            svt_data=self.svt_data,
            invert_perspective=invert_perspective,
            triggered_actor_target=(
                self.triggered_actor_target
                if triggered_actor_target is None
                else triggered_actor_target
            ),
            locale=self.locale,
            outer_trait_ids=self.outer_trait_ids,
            unnamed_outer_trigger=self.unnamed_outer_trigger,
            referenced_traits=self.referenced_traits,
            buff_trait_freq=self.buff_trait_freq,
        )
